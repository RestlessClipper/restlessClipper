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
  const { id, display_name, platform_id = 'twitch', priority = 5, monitoring_enabled = 1 } = body || {};
  if (!id || !display_name) return err('id and display_name required');
  await run(env, `INSERT INTO streamers (id, display_name, platform_id, priority, monitoring_enabled, updated_at)
                   VALUES (?, ?, ?, ?, ?, datetime('now'))
                   ON CONFLICT(id) DO UPDATE SET
                     display_name = excluded.display_name,
                     platform_id = excluded.platform_id,
                     priority = excluded.priority,
                     monitoring_enabled = excluded.monitoring_enabled,
                     updated_at = datetime('now')`,
                   [id, display_name, platform_id, priority, monitoring_enabled ? 1 : 0]);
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
// Cron: alle 5 Minuten → Streamer-Status prüfen (Phase 2)
// ---------------------------------------------------------------------------
async function handleCron(scheduled, env, ctx) {
  console.log('[cron] scheduled streamer check', scheduled.cron);
  try {
    await run(env, `INSERT INTO processing_jobs (job_type, status, runner, started_at)
                     VALUES ('monitor','running','cron', datetime('now'))`);

    // Twitch-Live-Status abrufen + in DB schreiben
    const status = await syncStreamStatuses(env);

    await log(env, 'info', 'cron', `Streamer-Check: live=${status.live}, neu=${status.started}, beendet=${status.ended}, GTA=${status.gta}`);

    await run(env, `UPDATE processing_jobs SET status='done', finished_at=datetime('now')
                     WHERE job_type='monitor' AND status='running' ORDER BY id DESC LIMIT 1`);
    return json({ ok: true, message: 'cron checked', ...status });
  } catch (e) {
    await log(env, 'error', 'cron', e.message);
    return err(e.message, 500);
  }
}

async function createJob(env, body) {
  const { clip_id, mode = 'A', post_mode = 'draft', idempotency_key } = body || {};
  if (!clip_id || !idempotency_key) return err('clip_id and idempotency_key required');

  // Rechte prüfen BEVOR ein Publish-Job erstellt wird
  const clip = await get(env, `SELECT streamer_id FROM clips WHERE id = ?`, [clip_id]);
  if (!clip) return err('clip not found', 404);

  const rights = await checkRight(env, clip.streamer_id, 'publish');
  if (!rights.allowed) return err(`publishing not allowed: ${rights.reason}`, 403, rights.reason);

  await run(env, `INSERT INTO publishing_jobs (clip_id, mode, post_mode, idempotency_key, status)
                   VALUES (?, ?, ?, ?, 'queued')`,
                   [clip_id, mode, post_mode, idempotency_key]);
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
async function getSettings(env) {
  const { results } = await all(env, `SELECT * FROM settings ORDER BY key`);
  return json({ settings: results });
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
      // ── Streamer (no auth in MVP; wird durch Dashboard-Login abgesichert) ──
      if (path === '/api/streamers' && method === 'GET') return getStreamers(env);
      if (path === '/api/streamers' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return upsertStreamer(env, body);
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
      if (path === '/api/clips' && method === 'GET') return getClips(env);

      // ── Rechte ──
      if (path === '/api/rights' && method === 'GET') return getRights(env);

      // ── Publishing-Jobs ──
      if (path === '/api/publish' && method === 'GET') return getJobs(env);
      if (path === '/api/publish' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return createJob(env, body);
      }

      // ── Stats ──
      if (path === '/api/stats' && method === 'GET') return getStats(env);

      // ── Settings ──
      if (path === '/api/settings' && method === 'GET') return getSettings(env);

      return err('not_found', 404);
    } catch (e) {
      await log(env, 'error', 'worker', e.message, request.method + ' ' + path);
      return err(e.message, 500);
    }
  },

  // ── Cron ──
  async scheduled(controller, env, ctx) {
    return handleCron(controller, env, ctx);
  },
};
