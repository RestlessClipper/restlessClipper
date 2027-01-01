// ===========================================================================
// GTA Clipping Platform – Cloudflare Worker API
// Einzige externe Integrationen: Twitch (Helix/EventSub), Zernio (Publishing),
// OpenRouter (KI, nur kostenlose Modelle). Keine TikTok-Direktintegration.
// ===========================================================================

import { all, get, run, getSetting, setSetting, log } from './lib/db.js';
import { checkRight, requireRight } from './lib/rights.js';
import { checkLimit, usageOverview } from './lib/costs.js';
import { chatMetrics, hypeScore, viralityScore, isSpamLike } from './lib/hype.js';
import { isDuplicateWindow, markWindowProcessed, phashSimilar } from './lib/dedupe.js';
import { getLiveStreams, syncStreamStatuses } from './lib/twitch.js';
import { planClipWindow, relativeSeconds, isSourceKindAllowed } from './lib/clip.js';
import { buildSubtitleCards, generateAssSubtitles } from './lib/subtitles.js';
import { computeCropTrack, reframeFilter } from './lib/reframe.js';
import { runQC, qcDecision } from './lib/qc.js';
import { zernioGetPost, handleZernioWebhook, requireTiktokConsent, zernioPresign, zernioListAccounts } from './lib/zernio.js';
import { getUserToken, buildOAuthUrl, exchangeCode, getUserAuthStatus } from './lib/twitch_auth.js';
import { processPublishingQueue, retryJob } from './lib/publish_queue.js';
import { buildCaption, buildCaptionRules } from './lib/captions.js';
import { fetchAndRegisterClips, downloadVideo } from './lib/twitch_clips.js';
import { storePerformance, getClipPerformance, getAllPerformance, getPerformanceByStreamer, getHypeVsPerformance, recordScoringVersion, getScoringVersions } from './lib/performance.js';

const ALLOWED_ORIGIN = '*';
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Request-Id',
};

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function err(message, status = 400, code = null) {
  return json({ error: message, ...(code ? { code } : {}) }, status);
}

function requireAuth(env, req) {
  // MVP: einfache Bearer-JWT-Prüfung gegen Supabase-JWT-Secret (wird in Phase 1
  // erst aufgesetzt; hier das Skelett, damit später der Schutz nahtlos passt).
  const auth = req.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return { token: auth.slice(7) };
}

async function withAuth(env, req, handler) {
  const user = requireAuth(env, req);
  if (!user) return err('authentication_required', 401);
  return handler(req);
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Streamer-Verwaltung (Bereich 3 im Dashboard)
// ---------------------------------------------------------------------------
async function getStreamers(env) {
  const { results } = await all(
    env,
    `SELECT s.*, p.status AS rights_status FROM streamers s
      LEFT JOIN permissions p ON p.streamer_id = s.id AND p.id = (
        SELECT MAX(id) FROM permissions WHERE streamer_id = s.id)
      ORDER BY s.priority`
  );
  return json({ streamers: results });
}

async function upsertStreamer(env, body) {
  const b = body || {};
  const id = b.id;
  if (!id) return err('id required');
  // Bestehende Werte übernehmen, damit Partial-Updates (nur Priorität oder nur
  // Monitoring) die übrigen Felder nicht auf Defaults zurücksetzen.
  const existing = await get(env, `SELECT * FROM streamers WHERE id = ?`, [id]);
  if (!existing && !b.display_name) return err('id and display_name required');
  const display_name = b.display_name ?? existing.display_name;
  const platform_id = b.platform_id ?? existing?.platform_id ?? 'twitch';
  const priority = b.priority ?? existing?.priority ?? 5;
  const monitoring_enabled = b.monitoring_enabled != null
    ? (b.monitoring_enabled ? 1 : 0)
    : (existing?.monitoring_enabled ?? 1);
  await run(env, `INSERT INTO streamers (id, display_name, platform_id, priority, monitoring_enabled, updated_at)
                   VALUES (?, ?, ?, ?, ?, datetime('now'))
                   ON CONFLICT(id) DO UPDATE SET
                     display_name = excluded.display_name,
                     platform_id = excluded.platform_id,
                     priority = excluded.priority,
                     monitoring_enabled = excluded.monitoring_enabled,
                     updated_at = datetime('now')`,
                   [id, display_name, platform_id, priority, monitoring_enabled]);
  return json({ ok: true });
}

async function deleteStreamer(env, id) {
  if (!id) return err('streamer id required');
  // Bestehende Permissions und Statistiken eines Streamers werden mit gelöscht,
  // damit keine verwaisten Rechte-Einträge bleiben.
  await run(env, `DELETE FROM permissions WHERE streamer_id = ?`, [id]);
  await run(env, `DELETE FROM streamers WHERE id = ?`, [id]);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
async function getSessions(env) {
  const { results } = await all(env, `SELECT * FROM stream_sessions ORDER BY started_at DESC LIMIT 100`);
  return json({ sessions: results });
}

// ---------------------------------------------------------------------------
// Events & Scores
// ---------------------------------------------------------------------------
async function getEvents(env) {
  const { results } = await all(env, `SELECT * FROM detected_events ORDER BY start_ts DESC LIMIT 200`);
  return json({ events: results });
}

async function createEvent(env, body) {
  const { session_id, streamer_id, event_type, start_ts, end_ts, peak_ts, description, source } = body || {};
  if (!streamer_id || !start_ts || !end_ts) return err('streamer_id, start_ts, end_ts required');

  // Rechte prüfen BEVOR ein Event verarbeitet wird
  const rights = await checkRight(env, streamer_id, 'process');
  if (!rights.allowed) return err(`processing not allowed: ${rights.reason}`, 403, rights.reason);

  const dup = await isDuplicateWindow(env, streamer_id, start_ts, end_ts);
  if (dup.duplicate) return err('duplicate_event_window', 409, dup.reason);

  const res = await run(env, `INSERT INTO detected_events (session_id, streamer_id, event_type, start_ts, end_ts, peak_ts, description, source)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [session_id || null, streamer_id, event_type, start_ts, end_ts, peak_ts || null, description || null, source || 'chat']);
  const eventId = res.meta.last_row_id;

  // Hype-Score initial (ohne Audio/Video-Daten, die kommen in Phase 3/4)
  const metrics = chatMetrics([]);
  const weights = (await getSetting(env, 'scoring.hype.weights', null)) || {};
  const score = hypeScore(metrics, weights);
  await run(env, `INSERT INTO event_scores (event_id, hype_score, virality_score, scoring_version, model_name)
                   VALUES (?, ?, 0, 'hype-v1', 'rules')`, [eventId]);

  await markWindowProcessed(env, streamer_id, start_ts, end_ts, eventId);
  return json({ event_id: eventId, hype_score: score }, 201);
}

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------
async function getClips(env) {
  const { results } = await all(env, `SELECT * FROM clips ORDER BY created_at DESC LIMIT 200`);
  return json({ clips: results });
}

// ---------------------------------------------------------------------------
// Videoquellen (Phase 4) – nur autorisierte Typen
// ---------------------------------------------------------------------------
async function addSource(env, body) {
  const { streamer_id, kind, location, session_id, duration_seconds, width, height, fps, permission_ref, notes } = body || {};
  if (!streamer_id || !location) return err('streamer_id and location required');

  // Nur autorisierte Quellentypen
  if (!isSourceKindAllowed(kind)) {
    return err('source_kind_not_allowed', 403, 'only streamer_file, authorized_feed, published_vod');
  }
  // Herkunfts-Autorisierung (Verarbeitung) muss dokumentiert sein
  const rights = await checkRight(env, streamer_id, 'process');
  if (!rights.allowed) return err(`source_rejected: ${rights.reason}`, 403, rights.reason);
  // Explizite Nachweis-Referenz fordern
  if (!permission_ref) return err('permission_ref required (Nachweis der Erlaubnis)', 400);

  await run(env,
    `INSERT INTO video_sources
       (streamer_id, kind, location, session_id, duration_seconds, width, height, fps, permission_ref, verified_at, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`,
    [streamer_id, kind, location, session_id || null, duration_seconds ?? null,
     width ?? null, height ?? null, fps ?? null, permission_ref, notes || null]
  );
  return json({ ok: true }, 201);
}

// ---------------------------------------------------------------------------
// Clip-Planung (Phase 4): aus einem Event einen Clip-Kandidaten ableiten
// ---------------------------------------------------------------------------
async function getSources(env, streamerId = null) {
  const sql = streamerId
    ? `SELECT v.*, s.display_name FROM video_sources v
       LEFT JOIN streamers s ON s.id = v.streamer_id
      WHERE v.streamer_id = ? ORDER BY v.created_at DESC LIMIT 200`
    : `SELECT v.*, s.display_name FROM video_sources v
       LEFT JOIN streamers s ON s.id = v.streamer_id
      ORDER BY v.created_at DESC LIMIT 200`;
  const { results } = await all(env, sql, streamerId ? [streamerId] : []);
  return json({ sources: results });
}

async function patchClip(env, clipId, body) {
  const allowed = ['status', 'storage_key', 'duration_seconds', 'qc_passed', 'qc_report', 'subtitle_style'];
  // Aliase akzeptieren (ältere Render-Skripte sendeten camelCase)
  const normalized = { ...body };
  if (normalized.storage_key === undefined && normalized.storageKey !== undefined) {
    normalized.storage_key = normalized.storageKey;
  }
  delete normalized.storageKey;
  const sets = [];
  const params = [];
  for (const k of Object.keys(normalized)) {
    if (!allowed.includes(k)) continue;
    sets.push(`${k} = ?`);
    params.push(normalized[k]);
  }
  if (!sets.length) return err('no valid fields', 400);
  sets.push("updated_at = datetime('now')");
  params.push(clipId);
  await run(env, `UPDATE clips SET ${sets.join(', ')} WHERE id = ?`, params);
  return json({ ok: true });
}

async function fuseSessionEvents(env, sessionId) {
  if (!sessionId) return err('session_id required', 400);
  const { results } = await all(env,
    `SELECT ts, event_type, source, confidence FROM detected_events
       WHERE session_id = ? ORDER BY start_ts ASC`,
    [sessionId]
  );
  // Fusion-Logik (reine JS, testbar)
  const { fuseEvents } = await import('./lib/fusion.js');
  const fused = fuseEvents(results);
  return json({ events: fused });
}

async function planClip(env, body) {
  const { event_id } = body || {};
  if (!event_id) return err('event_id required');

  const ev = await get(env, `SELECT * FROM detected_events WHERE id = ?`, [event_id]);
  if (!ev) return err('event not found', 404);

  // Rechte
  const rights = await checkRight(env, ev.streamer_id, 'process');
  if (!rights.allowed) return err(`processing not allowed: ${rights.reason}`, 403, rights.reason);

  // Passende autorisierte Quelle
  const src = await get(env,
    `SELECT * FROM video_sources WHERE streamer_id = ? AND session_id IS ? ORDER BY id DESC LIMIT 1`,
    [ev.streamer_id, ev.session_id ?? null]
  ) || await get(env,
    `SELECT * FROM video_sources WHERE streamer_id = ? ORDER BY id DESC LIMIT 1`,
    [ev.streamer_id]
  );
  if (!src) return err('no_authorized_source', 409, 'authorized video source required');

  // Peak relativ zur Quelle
  const session = ev.session_id
    ? await get(env, `SELECT started_at FROM stream_sessions WHERE id = ?`, [ev.session_id])
    : null;
  const sourceStartIso = session?.started_at || src.created_at;
  const peakSec = relativeSeconds(ev.peak_ts || ev.start_ts, sourceStartIso);

  const cfg = (await getSetting(env, 'clip', null)) || {};
  const win = planClipWindow({
    peakSeconds: Math.max(0, peakSec),
    sourceDuration: src.duration_seconds || 0,
    preRoll: cfg.pre_roll_seconds ?? 5,
    postRoll: cfg.post_roll_seconds ?? 5,
    minSeconds: cfg.min_seconds ?? 8,
    maxSeconds: cfg.max_seconds ?? 45,
  });

  // Duplikatschutz: existiert für dieses Event schon ein Clip?
  const existing = await get(env,
    `SELECT id FROM clips WHERE event_id = ? AND status NOT IN ('deleted','archived') LIMIT 1`, [ev.id]);
  if (existing) {
    return json({ ok: true, duplicate: true, clip_id: existing.id, window: win }, 200);
  }

  const res = await run(env,
    `INSERT INTO clips (event_id, streamer_id, status, duration_seconds)
     VALUES (?, ?, 'candidate', ?)`,
    [ev.id, ev.streamer_id, win.duration]
  );

  return json({
    ok: true,
    clip_id: res.meta.last_row_id,
    source_id: src.id,
    window: win,
    peak_relative_seconds: peakSec,
  }, 201);
}

// ---------------------------------------------------------------------------
// Rechte
// ---------------------------------------------------------------------------
async function getRights(env) {
  const { results } = await all(env, `SELECT * FROM permissions ORDER BY created_at DESC`);
  return json({ permissions: results });
}

// ---------------------------------------------------------------------------
// Publishing-Jobs (Zernio, Modus A/B)
// ---------------------------------------------------------------------------
async function getJobs(env) {
  const { results } = await all(env, `SELECT * FROM publishing_jobs ORDER BY created_at DESC LIMIT 200`);
  return json({ jobs: results });
}

async function ingestChat(env, body) {
  const { messages } = body || {};
  if (!Array.isArray(messages)) return err('messages array required', 400);

  let saved = 0;
  for (const m of messages) {
    // channel = streamer-id (lowercase), sofern vorhanden
    if (!m.channel || !m.message || !m.username) continue;
    try {
      await run(
        env,
        `INSERT INTO chat_messages (session_id, streamer_id, ts, user_id, user_name, message, emotes, badges, msg_type, created_at)
         VALUES (
           (SELECT id FROM stream_sessions WHERE streamer_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1),
           ?, ?, ?, ?, ?, ?, ?, 'chat', datetime('now'))
        `,
        [m.channel.toLowerCase(), m.channel.toLowerCase(), m.ts, m.username.toLowerCase(), m.username,
         m.message, JSON.stringify(m.emotes || []), JSON.stringify(m.badges || [])]
      );
      saved++;
    } catch {
      // einzelne Nachricht überspringen (z.B. keine offene Session)
    }
  }
  return json({ saved });
}

// ---------------------------------------------------------------------------
// Hype-Erkennung (Phase 3): Chat-Metriken über ein Zeitfenster berechnen,
// Spam herausfiltern, Hype-Score 0–100 vergeben, Event anlegen.
// ---------------------------------------------------------------------------
async function detectHype(env) {
  // Alle offenen GTA-Sessions
  const { results: sessions } = await all(env,
    `SELECT s.id, s.streamer_id, s.started_at, s.game_name
       FROM stream_sessions s
      WHERE s.ended_at IS NULL`
  );
  if (!sessions.length) return { detected: 0, reason: 'no_live_gta_sessions' };

  const settings = await getSetting(env, 'scoring.hype', null) || {};
  const weights = settings.weights || { chat_activity: 30, distinct_reactions: 20, language_content: 20, audio_events: 15, visual_events: 15 };
  const minScore = settings.min_score_for_clip ?? 45;
  const windowSeconds = 60; // 60-Sekunden-Fenster

  const detected = [];
  const now = Date.now();

  for (const session of sessions) {
    // Letztes Fenster: [now - window, now]
    const winStart = new Date(now - windowSeconds * 1000).toISOString();
    const { results: msgs } = await all(env,
      `SELECT ts, user_id, user_name, message, emotes, badges, msg_type
         FROM chat_messages
        WHERE session_id = ? AND ts >= ?
        ORDER BY ts ASC`,
      [session.id, winStart]
    );
    if (!msgs.length) continue;

    const metrics = chatMetrics(msgs);
    if (metrics.messages < 5) continue; // Rauschen unter 5 Nachrichten ignorieren

    const score = hypeScore(metrics, weights);
    if (score < minScore) continue;

    // Spam-Anteil zu hoch? → nicht als Hype werten
    if (metrics.spamRemoved > metrics.messages * 0.5) continue;

    // Peak-Zeitpunkt = Zeitpunkt der Nachricht mit höchster Keyword-Dichte
    let peakTs = msgs[0].ts;
    let bestKw = -1;
    for (const m of msgs) {
      const kw = countHypeKeywords(m.message);
      if (kw > bestKw) { bestKw = kw; peakTs = m.ts; }
    }

    // Event-Typ aus Keywords ableiten (regelbasiert, keine erfundenen Zahlen)
    const allText = msgs.map((m) => m.message.toLowerCase()).join(' ');
    let eventType = 'chat_spike';
    if (/lmao|haha|lol|lach/.test(allText)) eventType = 'funny_moment';
    else if (/wtf|oh nein|warum|was ist|überraschung/.test(allText)) eventType = 'surprise';
    else if (/kill|gestorben|dead|rage/.test(allText)) eventType = 'death';
    else if (/klug|smart|nice|pro|play/.test(allText)) eventType = 'good_play';
    else if (/krass|mega|hammer|wahnsinn|geil/.test(allText)) eventType = 'hype';

    const startTs = msgs[0].ts;
    const endTs = msgs[msgs.length - 1].ts;

    // Rechte prüfen (Processing)
    const rights = await checkRight(env, session.streamer_id, 'process');
    if (!rights.allowed) {
      await log(env, 'warn', 'hype', `Processing nicht erlaubt für ${session.streamer_id} (${rights.reason})`);
      continue;
    }

    // Duplikat prüfen
    const dup = await isDuplicateWindow(env, session.streamer_id, startTs, endTs);
    if (dup.duplicate) continue;

    // Event anlegen
    const res = await run(env,
      `INSERT INTO detected_events (session_id, streamer_id, event_type, start_ts, end_ts, peak_ts, description, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'chat')`,
      [session.id, session.streamer_id, eventType, startTs, endTs, peakTs,
       `Chat-Hype (${metrics.messages} Msg, ${metrics.distinctUsers} User, Score ${score})`]
    );
    const eventId = res.meta.last_row_id;

    // Score speichern (versioniert)
    await run(env,
      `INSERT INTO event_scores (event_id, hype_score, virality_score, hype_breakdown, scoring_version, model_name)
       VALUES (?, ?, 0, ?, 'hype-v1', 'rules')`,
      [eventId, score, JSON.stringify({ metrics, weights, spamRemoved: metrics.spamRemoved })]
    );

    await markWindowProcessed(env, session.streamer_id, startTs, endTs, eventId);
    detected.push({ event_id: eventId, streamer_id: session.streamer_id, score, event_type: eventType });
  }

  return { detected: detected.length, events: detected };
}

// ---------------------------------------------------------------------------
// Aufraeumen: alte Chat-Nachrichten loeschen
// Die Hype-Erkennung braucht nur das 60s-Fenster; alte Zeilen blaehen die
// Tabelle auf und kosten bei Scans D1-Lesekontingent (Free-Tier-Limit).
// ---------------------------------------------------------------------------
const CHAT_RETENTION_DAYS = 2;
const CHAT_DELETE_BATCH = 5000;

async function cleanupOldChat(env) {
  let days = Number(env.CHAT_RETENTION_DAYS || 0);
  if (!(days > 0)) days = CHAT_RETENTION_DAYS;
  const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  // In Bloecken loeschen (Write-Limit schonen); Cron laeuft oft genug, um Rest abzubauen
  const res = await run(
    env,
    `DELETE FROM chat_messages WHERE id IN (
       SELECT id FROM chat_messages WHERE ts < ? LIMIT ?
     )`,
    [cutoff, CHAT_DELETE_BATCH]
  );
  return res?.meta?.changes ?? 0;
}

// ---------------------------------------------------------------------------
// Cron: alle 5 Minuten → Streamer-Status prüfen (Phase 2)
// ---------------------------------------------------------------------------
async function handleCron(scheduled, env, ctx) {
  console.log('[cron] scheduled streamer check', scheduled.cron);
  try {
    await run(env, `INSERT INTO processing_jobs (job_type, status, runner, started_at)
                     VALUES ('monitor','running','cron', datetime('now'))`);

    // 1) Twitch-Live-Status abrufen + in DB schreiben
    const status = await syncStreamStatuses(env);
    await log(env, 'info', 'cron', `Streamer-Check: live=${status.live}, neu=${status.started}, beendet=${status.ended}`);

    // 2) Hype-Erkennung auf allen offenen Sessions
    //    Deaktiviert: Chats haben aktuell keine Funktion -> keine Chat-Reads sparen.
    //    Wieder an: env CHAT_HYPE_ENABLED=1 setzen.
    let hype = { detected: 0, events: [] };
    if (env.CHAT_HYPE_ENABLED === '1') {
      hype = await detectHype(env);
      await log(env, 'info', 'cron', `Hype-Erkennung: ${hype.detected} Events`, JSON.stringify(hype.events));
    }

    // 3) Bestehende Twitch-Clips als Quellen abholen und als Clips registrieren
    const clipReg = await fetchAndRegisterClips(env);
    await log(env, 'info', 'cron', `Twitch-Clips: ${clipReg.registered} neue von ${clipReg.clips}`, JSON.stringify(clipReg));

    // 4) Alte Chat-Nachrichten loeschen (D1-Lesekontingent schonen)
    const chatDeleted = await cleanupOldChat(env);
    if (chatDeleted > 0) {
      await log(env, 'info', 'cron', `Chat-Aufraeumen: ${chatDeleted} alte Nachrichten geloescht`);
    }

    await run(env, `UPDATE processing_jobs SET status='done', finished_at=datetime('now')
                     WHERE job_type='monitor' AND status='running' ORDER BY id DESC LIMIT 1`);
    return json({ ok: true, message: 'cron checked', ...status, ...hype, clips: clipReg, chat_deleted: chatDeleted });
  } catch (e) {
    await log(env, 'error', 'cron', e.message);
    return err(e.message, 500);
  }
}

async function createJob(env, body) {
  const { clip_id, mode = 'A', post_mode = 'draft', idempotency_key, caption = null, hashtags = null } = body || {};
  const tiktok_settings = (body || {}).tiktok_settings ?? (body || {}).tiktokSettings ?? null;
  if (!clip_id || !idempotency_key) return err('clip_id and idempotency_key required');

  // Rechte prüfen BEVOR ein Publish-Job erstellt wird
  const clip = await get(env, `SELECT streamer_id FROM clips WHERE id = ?`, [clip_id]);
  if (!clip) return err('clip not found', 404);

  const rights = await checkRight(env, clip.streamer_id, 'publish');
  if (!rights.allowed) return err(`publishing not allowed: ${rights.reason}`, 403, rights.reason);

  const asJson = (v) => (v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v)));
  await run(env, `INSERT INTO publishing_jobs (clip_id, mode, post_mode, idempotency_key, status, caption, hashtags, tiktok_settings)
                   VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`,
                   [clip_id, mode, post_mode, idempotency_key, caption, asJson(hashtags), asJson(tiktok_settings)]);
  return json({ ok: true, idempotency_key }, 201);
}

// ---------------------------------------------------------------------------
// Stats (Bereiche 4 & 6 im Dashboard)
// ---------------------------------------------------------------------------
async function getStats(env) {
  const stats = {};
  stats.clips_by_status = (await all(env, `SELECT status, COUNT(*) c FROM clips GROUP BY status`)).results;
  stats.events_by_type = (await all(env, `SELECT event_type, COUNT(*) c FROM detected_events GROUP BY event_type`)).results;
  stats.top_streamers = (await all(env, `SELECT s.display_name, COUNT(c.id) c
     FROM streamers s LEFT JOIN clips c ON c.streamer_id = s.id GROUP BY s.id ORDER BY c DESC LIMIT 10`)).results;
  stats.costs = await usageOverview(env);
  return json(stats);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const SENSITIVE_SETTING = /(token|secret|api_?key|password|credential)/i;

async function getSettings(env) {
  const { results } = await all(env, `SELECT * FROM settings ORDER BY key`);
  // Secrets niemals ueber die API ausliefern (App-/User-Tokens etc. maskieren)
  const settings = (results || []).map((row) =>
    SENSITIVE_SETTING.test(row.key)
      ? { ...row, value: null, redacted: true }
      : row
  );
  return json({ settings });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '');
    const method = request.method;

    // OPTIONS preflight
    if (method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });

    // Gesundheitscheck
    if (path === '/api/health') return json({ ok: true, service: 'gta-clipping-api' });

    try {
      // ── Interne Cron-Endpunkte (für Orchestrator) ──
      if (path === '/api/cron' && (method === 'POST' || method === 'GET')) {
        const status = await syncStreamStatuses(env);
        await log(env, 'info', 'cron', `Streamer-Check: live=${status.live}, neu=${status.started}, beendet=${status.ended}, GTA=${status.gta}`);
        let hype = { detected: 0, events: [] };
        if (env.CHAT_HYPE_ENABLED === '1') {
          hype = await detectHype(env);
          await log(env, 'info', 'cron', `Hype-Erkennung: ${hype.detected} Events`, JSON.stringify(hype.events));
        }
        return json({ ok: true, ...status, ...hype });
      }

      // ── Render-Job (Phase 4.5) ──
      if (path === '/api/render-job' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { clip_id } = body || {};
        if (!clip_id) return err('clip_id required', 400);

        const clip = await get(env, `SELECT * FROM clips WHERE id = ?`, [clip_id]);
        if (!clip) return err('clip not found', 404);
        if (clip.status !== 'candidate') return err('clip not in candidate status', 400);

        await run(env,
          `UPDATE clips SET status = 'processing', updated_at = datetime('now') WHERE id = ?`,
          [clip_id]
        );
        return json({ ok: true, clip_id, status: 'processing' });
      }

      if (path === '/api/chat/collect' && method === 'POST') {
        // Platzhalter: Chat-Collection läuft extern (scripts/chat_collector.mjs via GitHub Actions)
        return json({ ok: true, message: 'Chat-Collection läuft extern' });
      }

      if (path === '/api/plan-clips' && method === 'POST') {
        // Clips für alle neuen Hype-Events planen (ohne Duplikate)
        const { results: events } = await all(env,
          `SELECT e.id, e.streamer_id, e.session_id, e.peak_ts, e.start_ts
             FROM detected_events e
             LEFT JOIN clips c ON c.event_id = e.id AND c.status NOT IN ('deleted','archived')
            WHERE c.id IS NULL
              AND e.source = 'chat'
            ORDER BY e.start_ts DESC
              LIMIT 20`
        );
        const planned = [];
        for (const ev of events || []) {
          try {
            const res = await planClip(env, { event_id: ev.id });
            planned.push(res);
          } catch (e) {
            await log(env, 'warn', 'plan-clips', `Event ${ev.id}: ${e.message}`);
          }
        }
        return json({ ok: true, planned: planned.length, clips: planned });
      }

      if (path === '/api/qc/run-all' && method === 'POST') {
        // QC für alle Clips mit Status 'candidate' oder 'processing'
        const { results: clips } = await all(env,
          `SELECT * FROM clips WHERE status IN ('candidate','processing') ORDER BY created_at DESC LIMIT 50`
        );
        const qcResults = [];
        for (const clip of clips || []) {
          try {
            const probe = { streams: [], format: {} };
            const report = runQC(clip, probe, {}, (await getSetting(env, 'qc', null)) || {});
            const decision = qcDecision(report);
            await run(env,
              `UPDATE clips SET status = ?, qc_passed = ?, qc_report = ?, updated_at = datetime('now')
               WHERE id = ?`,
              [decision === 'pass' ? 'ready' : (decision === 'reject' ? 'rejected' : 'processing'),
               decision === 'pass' ? 1 : 0,
               JSON.stringify(report),
               clip.id]
            );
            qcResults.push({ clip_id: clip.id, decision, score: report.score });
          } catch (e) {
            await log(env, 'error', 'qc', `Clip ${clip.id}: ${e.message}`);
          }
        }
        return json({ ok: true, qc: qcResults });
      }

      // ── Streamer (no auth in MVP; wird durch Dashboard-Login abgesichert) ──
      if (path === '/api/streamers' && method === 'GET') return getStreamers(env);
      if (path === '/api/streamers' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return upsertStreamer(env, body);
      }
      if (path === '/api/streamers' && method === 'DELETE') {
        const { id } = await request.json().catch(() => ({}));
        return deleteStreamer(env, id);
      }

      // ── Sessions ──
      if (path === '/api/sessions' && method === 'GET') return getSessions(env);

      // ── Chat-Eingang (vom anonymen Collector) ──
      if (path === '/api/chat' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return ingestChat(env, body);
      }

      // ── Events ──
      if (path === '/api/events' && method === 'GET') return getEvents(env);
      if (path === '/api/events' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return createEvent(env, body);
      }

      // ── Clips ──
      if (path === '/api/clips' && method === 'GET') {
        const status = url.searchParams.get('status');
        const limit = Math.min(Number(url.searchParams.get('limit') || 200), 200);
        const rows = status
          ? await all(env, `SELECT * FROM clips WHERE status = ? ORDER BY created_at DESC LIMIT ?`, [status, limit])
          : await all(env, `SELECT * FROM clips ORDER BY created_at DESC LIMIT ?`, [limit]);
        return json({ clips: rows.results });
      }
      if (/^\/api\/clips\/\d+$/.test(path) && method === 'PATCH') {
        const clipId = Number(path.split('/').pop());
        const body = await request.json().catch(() => ({}));
        return patchClip(env, clipId, body);
      }
      if (/^\/api\/clips\/\d+$/.test(path) && method === 'GET') {
        const clipId = Number(path.split('/').pop());
        const clip = await get(env, `SELECT * FROM clips WHERE id = ?`, [clipId]);
        if (!clip) return err('clip not found', 404);
        return json({ clip });
      }

      // ── Videoquellen (Phase 4) ──
      if (path === '/api/sources' && method === 'GET') {
        const streamerId = url.searchParams.get('streamer_id');
        return getSources(env, streamerId);
      }
      if (path === '/api/sources' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return addSource(env, body);
      }
      // ── Clip-Planung (Phase 4) ──
      if (path === '/api/plan-clip' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return planClip(env, body);
      }

      // ── Ereignis-Fusion (Phase 4) ──
      if (path === '/api/fuse-events' && method === 'GET') {
        const sessionId = url.searchParams.get('session_id');
        return fuseSessionEvents(env, sessionId);
      }

      // ── Rechte ──
      if (path === '/api/rights' && method === 'GET') return getRights(env);

      // ── Publishing-Jobs ──
      if (path === '/api/publish' && method === 'GET') return getJobs(env);
      if (path === '/api/publish' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return createJob(env, body);
      }

      // ── Untertitel (Phase 5) ──
      if (path === '/api/subtitles' && method === 'GET') {
        const clipId = Number(url.searchParams.get('clip_id'));
        if (!clipId) return err('clip_id required', 400);
        const sub = await get(env, `SELECT * FROM clip_subtitles WHERE clip_id = ?`, [clipId]);
        return json({ subtitle: sub || null });
      }
      if (path === '/api/subtitles/build' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { clip_id, words } = body || {};
        if (!clip_id || !Array.isArray(words)) return err('clip_id and words required', 400);
        const cfg = (await getSetting(env, 'subtitles', null)) || {};
        const cards = buildSubtitleCards(words, cfg);
        return json({ cards });
      }

      // ── Reframing (Phase 5) ──
      if (path === '/api/reframe' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { frames } = body || {};
        if (!Array.isArray(frames)) return err('frames required', 400);
        const cfg = (await getSetting(env, 'reframe', null)) || {};
        const track = computeCropTrack(frames, cfg);
        return json({ track });
      }

      // ── Qualitätskontrolle (Phase 6) ──
      if (path === '/api/qc' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { clip, probe, measurements } = body || {};
        if (!clip || !probe) return err('clip and probe required', 400);
        const cfg = (await getSetting(env, 'qc', null)) || {};
        const report = runQC(clip, probe, measurements || {}, cfg);
        const decision = qcDecision(report);
        return json({ ...report, decision });
      }

      // ── Caption- & Hashtag-Generierung (Phase 7 Teil 2, Anforderung 18) ──
      if (path === '/api/caption/build' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { event_type, streamer_slug, game_name, extra_tags } = body || {};
        if (!event_type) return err('event_type required', 400);
        const result = buildCaptionRules({ eventType: event_type, streamerSlug: streamer_slug, gameName: game_name, extraTags: extra_tags || [] });
        return json(result);
      }
      if (path === '/api/caption/generate' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { event_type, streamer_slug, game_name } = body || {};
        if (!event_type) return err('event_type required', 400);
        const result = await buildCaption(env, { eventType: event_type, streamerSlug: streamer_slug, gameName: game_name });
        return json(result);
      }

      // ── Publishing Queue (Phase 7 Teil 2) ──
      if (path === '/api/publish/process' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const dryRun = Boolean(body.dryRun);
        const limit = Math.min(Number(body.limit || 5), 10);
        const result = await processPublishingQueue(env, { dryRun, limit });
        return json(result);
      }
      if (path === '/api/publish/retry' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.job_id) return err('job_id required', 400);
        const result = await retryJob(env, body.job_id);
        return json(result);
      }

      // ── Zernio Publishing (Phase 7) ──
      if (path === '/api/zernio/post' && method === 'GET') {
        const postId = url.searchParams.get('post_id');
        if (!postId) return err('post_id required', 400);
        const post = await zernioGetPost(env, postId);
        return json(post);
      }

      // Zernio Webhook (idempotent, kein Geheimnis nötig – Signaturprüfung folgt)
      if (path === '/api/zernio/webhook' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const result = await handleZernioWebhook(env, body);
        return json(result);
      }

      // ── Performance-Analyse (Phase 8) ──
      if (path === '/api/performance/store' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const id = await storePerformance(env, body);
        return json({ id }, 201);
      }
      if (path === '/api/performance/clip' && method === 'GET') {
        const clipId = Number(url.searchParams.get('clip_id'));
        if (!clipId) return err('clip_id required', 400);
        return json(await getClipPerformance(env, clipId));
      }
      if (path === '/api/performance/all' && method === 'GET') {
        return json({ metrics: await getAllPerformance(env) });
      }
      if (path === '/api/performance/streamer' && method === 'GET') {
        return json({ by_streamer: await getPerformanceByStreamer(env) });
      }
      if (path === '/api/performance/hype-vs-performance' && method === 'GET') {
        return json({ comparisons: await getHypeVsPerformance(env) });
      }

      // ── Scoring-Versionen (manuell, kein automatisches Training) ──
      if (path === '/api/scoring/version' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const id = await recordScoringVersion(env, body);
        return json({ id }, 201);
      }
      if (path === '/api/scoring/versions' && method === 'GET') {
        return json({ versions: await getScoringVersions(env) });
      }

      // TikTok-Zustimmungsprüfung (vor Veröffentlichung)
      if (path === '/api/zernio/consent-check' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        try {
          requireTiktokConsent(body.tiktok_settings || {});
          return json({ ok: true, message: 'TikTok-Zustimmungen vorhanden' });
        } catch (e) {
          return err(e.message, 403, e.code);
        }
      }

      // ── Zernio Media Presign ──
      if (path === '/api/zernio/presign' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const { filename, contentType } = body || {};
        if (!filename || !contentType) return err('filename and contentType required', 400);
        const result = await zernioPresign(env, { filename, contentType });
        return json(result);
      }
      // Diagnose: zeigt, welche Zernio-URL/Header benutzt werden (ohne Secrets)
      if (path === '/api/zernio/debug' && method === 'GET') {
        return json({
          base: env.ZERNIO_API_BASE || 'https://zernio.com/api/v1',
          hasKey: Boolean(env.ZERNIO_API_KEY),
          hasTiktokAccountId: Boolean(env.ZERNIO_TIKTOK_ACCOUNT_ID),
        });
      }
      // Debug: listet Accounts auf, die mit dem API-Key verbunden sind
      if (path === '/api/zernio/accounts' && method === 'GET') {
        try {
          const accounts = await zernioListAccounts(env);
          // Auf nicht-sensible Felder projizieren (keine Tokens/Secrets leaken)
          const minimal = (accounts.accounts || []).map(a => ({
            _id: a._id,
            platform: a.platform,
            username: a.username,
            displayName: a.displayName,
            status: a.status,
            platformUserId: a.platformUserId,
          }));
          return json({ accounts: minimal });
        } catch (e) {
          return json({ error: e.message }, 500);
        }
      }

      // ── Hype-Detection (Phase 3) ──
      if (path === '/api/hype-detect' && method === 'GET') {
        const result = await detectHype(env);
        return json(result);
      }

      // ── Twitch User-Autorisierung (Phase 4.5) ──
      if (path === '/api/twitch/auth/url' && method === 'GET') {
        return json({ url: buildOAuthUrl(env), hint: 'Diese URL im Browser öffnen und autorisieren.' });
      }
      if (path === '/api/twitch/auth/callback' && method === 'GET') {
        const code = url.searchParams.get('code');
        const oauthError = url.searchParams.get('error_description') || url.searchParams.get('error');
        if (oauthError) return json({ ok: false, error: oauthError }, 400);
        if (!code) return err('code required', 400);
        try {
          const result = await exchangeCode(env, code);
          return json({ ok: true, message: 'Twitch autorisiert', expires_at: new Date(result.expires_at).toISOString() });
        } catch (e) {
          return err(e.message, 400);
        }
      }
      if (path === '/api/twitch/auth/status' && method === 'GET') {
        return json(await getUserAuthStatus(env));
      }

      // ── Manuelles Abholen der Twitch-Clips (zusaetzlich zum Cron) ──
      if (path === '/api/fetch-clips' && method === 'POST') {
        const result = await fetchAndRegisterClips(env);
        return json({ ok: true, ...result });
      }

      // ── Stats ──
      if (path === '/api/stats' && method === 'GET') return getStats(env);

      // ── Settings ──
      if (path === '/api/settings' && method === 'GET') return getSettings(env);

      return err('not_found', 404);
    } catch (e) {
      try {
        await log(env, 'error', 'worker', e.message, request.method + ' ' + path);
      } catch (logErr) {
        // Logging darf den Fehler nie unterbrechen
      }
      return err(e.message, 500);
    }
  },

  // ── Cron ──
  async scheduled(controller, env, ctx) {
    return handleCron(controller, env, ctx);
  },
};
