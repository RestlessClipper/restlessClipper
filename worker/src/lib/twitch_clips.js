// ===========================================================================
// Twitch Clips Integration (Phase 4.5): bestehende Clips automatisch abholen
// und als autorisierte Videoquellen registrieren.
// Nutzt Twitch Helix Get Clips (App Access Token, kein User-Token nötig).
// yt-dlp lädt Twitch-Clip-URLs direkt herunter.
// ===========================================================================

import { all, get, run } from './db.js';
import { pickLayout } from './layout.js';

const HELIX_BASE = 'https://api.twitch.tv/helix';

// Bekannte deutsche Gaming-Streamer (Twitch-Logins)
const GERMAN_STREAMERS = [
  'trymacs',
  'papaplatte',
  'eliasn97',
  'xrohat',
  'montanablack88',
  'rewinside',
  'icrimax',
  'knossi',
  'paluten',
  'reved',
  'kaptain',
];

/** Holt einen App Access Token (gecached in D1). */
export async function getAppToken(env) {
  const cached = await get(env, `SELECT value FROM settings WHERE key = 'twitch.app_token'`, []);
  const now = Date.now();
  if (cached && cached.value) {
    try {
      const data = JSON.parse(cached.value);
      // Plausibilitaet: Twitch-App-Tokens laufen weit vor +31 Tagen ab. Ein
      // expires_at in ferner Zukunft deutet auf einen veralteten/seedierten
      // Cache-Eintrag hin -> nicht blind wiederverwenden.
      const plausible = data.expires_at > now + 60_000 && data.expires_at <= now + 31 * 24 * 60 * 60 * 1000;
      if (data.token && plausible) return { token: data.token, clientId: env.TWITCH_CLIENT_ID };
    } catch { /* falls JSON kaputt, neu laden */ }
  }

  const clientId = env.TWITCH_CLIENT_ID;
  const clientSecret = env.TWITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('TWITCH_CLIENT_ID/TWITCH_CLIENT_SECRET fehlen');

  const res = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
  });
  if (!res.ok) throw new Error(`Twitch App-Token Fehler ${res.status}`);
  const data = await res.json();
  // Twitch liefert das Token als access_token (nicht token) – wie in twitch_auth.js
  const token = data.access_token || data.token;
  if (!token) throw new Error('Twitch App-Token Antwort ohne access_token');
  const expiresAt = now + (data.expires_in || 3600) * 1000;
  await run(env, `INSERT INTO settings (key, value, updated_at) VALUES ('twitch.app_token', ?, datetime('now'))
                  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [JSON.stringify({ token, expires_at: expiresAt })]);
  return { token, clientId };
}

/** Helix-GET mit einem 401-Retry: bei abgelaufenem Cache-Token Cache loeschen, frisches Token holen, einmal wiederholen. */
async function helixGet(env, url) {
  let { token, clientId } = await getAppToken(env);
  const headers = () => ({ 'Authorization': `Bearer ${token}`, 'Client-Id': clientId });
  let res = await fetch(url, { headers: headers() });
  if (res.status === 401) {
    await run(env, `DELETE FROM settings WHERE key = 'twitch.app_token'`, []);
    ({ token, clientId } = await getAppToken(env));
    res = await fetch(url, { headers: headers() });
  }
  return res;
}

/** Löst einen Twitch-Login-Namen in die numerische User-ID auf. */
export async function resolveBroadcasterId(env, login) {
  const cached = await get(env, `SELECT external_id FROM streamers WHERE id = ?`, [login]);
  if (cached?.external_id) return cached.external_id;

  const res = await helixGet(env, `${HELIX_BASE}/users?login=${encodeURIComponent(login)}`);
  if (!res.ok) throw new Error(`Twitch Users API ${res.status}`);
  const data = await res.json();
  const user = data.data?.[0];
  if (!user?.id) throw new Error(`Twitch-Kanal nicht gefunden: ${login}`);

  await run(env, `UPDATE streamers SET external_id = ? WHERE id = ?`, [user.id, login]);
  return user.id;
}

/**
 * Holt die beliebtesten Clips eines Streamers von Twitch Helix.
 * @param {string} login - Twitch-Login-Name (z.B. "trymacs")
 * @returns {Array<{id, title, video_url, created_at, duration, view_count, game_name, thumbnail_url}>}
 */
export async function getClipsForStreamer(env, login, limit = 5) {
  const broadcasterId = await resolveBroadcasterId(env, login);

  const url = new URL(`${HELIX_BASE}/clips`);
  url.searchParams.set('broadcaster_id', broadcasterId);
  url.searchParams.set('first', String(Math.min(limit, 100)));
  url.searchParams.set('started_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());

  const res = await helixGet(env, url.toString());
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Twitch Clips API ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();

  return (data.data || [])
    .map((c) => {
      // Primaer die Clip-Seite aus Helix (`url`) nutzen – yt-dlp laedt sie direkt.
      // Die fruehere Thumbnail->MP4-Ersetzung passt aufs neue Thumbnail-Format
      // (…/landscape/thumb/thumb-0000000000-480x272.jpg) nicht mehr und lieferte JPGs.
      const derivedMp4 = c.thumbnail_url
        ? c.thumbnail_url
            .replace(/-preview-\d+x\d+\.jpg$/, '.mp4')
            .replace(/\/thumb\/thumb-\d+-\d+x\d+\.jpg$/, '.mp4')
        : null;
      return {
        id: c.id,
        title: c.title,
        video_url: c.url || derivedMp4,
        created_at: c.created_at,
        duration: c.duration || 30,
        view_count: c.view_count || 0,
        game_id: c.game_id || null,
        game_name: c.game_name || '',
        thumbnail_url: c.thumbnail_url,
      };
    })
    .sort((a, b) => b.view_count - a.view_count);
}

/** Kategorie-Name zu einer game_id (Helix /games), mit Cache pro Lauf. Gibt '' zurueck, wenn unbekannt. */
async function lookupGameName(env, gameId, cache) {
  if (!gameId) return '';
  if (cache.has(gameId)) return cache.get(gameId);
  let name = '';
  try {
    const res = await helixGet(env, `${HELIX_BASE}/games?id=${encodeURIComponent(gameId)}`);
    if (res.ok) {
      const data = await res.json();
      name = data.data?.[0]?.name || '';
    }
  } catch { /* Name ist nur fuer Layout-Auswahl, Fehler nicht kritisch */ }
  cache.set(gameId, name);
  return name;
}

/**
 * Lädt ein Twitch-Clip-Video herunter. yt-dlp lädt Twitch-Clip-URLs direkt herunter.
 * @param {string} clipUrl - Twitch-Clip-URL (https://www.twitch.tv/streamer/clip/ID)
 * @param {string} outputPath - Zieldatei (MP4)
 */
export async function downloadVideo(clipUrl, outputPath) {
  await execFileSync('yt-dlp', [
    '-f', 'best[ext=mp4]/best',
    '--no-playlist',
    '--output', outputPath,
    clipUrl,
  ], { stdio: 'pipe', maxBuffer: 200 * 1024 * 1024 });
  return outputPath;
}

import { execFileSync } from 'node:child_process';

/**
 * Registriert neue Twitch-Clips als autorisierte Videoquellen und erstellt
 * Clip-Kandidaten für die Render-Pipeline.
 * @returns {Promise<{registered:number, clips:number, candidates:number}>}
 */
export async function fetchAndRegisterClips(env) {
  let registered = 0;
  let totalClips = 0;
  let candidates = 0;
  let failures = 0;
  let lastError = null;
  const gameNameCache = new Map();

  for (const login of GERMAN_STREAMERS) {
    try {
      // Streamer in DB anlegen falls nicht vorhanden
      let streamer = await get(env, `SELECT id FROM streamers WHERE id = ?`, [login]);
      if (!streamer) {
        await run(env,
          `INSERT INTO streamers (id, display_name, platform_id, monitoring_enabled, updated_at)
           VALUES (?, ?, 'twitch', 1, datetime('now'))`,
          [login, login.charAt(0).toUpperCase() + login.slice(1)]);
      }

      const clips = await getClipsForStreamer(env, login, 5);
      totalClips += clips.length;

      console.log('[twitch_clips] Streamer', login, 'hat', clips.length, 'Clips');

      for (const c of clips) {
        if (!c.video_url) {
          console.log('[twitch_clips] Kein video_url bei Clip', c.id);
          continue;
        }

        // Bereits registriert?
        const existing = await get(env, `SELECT id FROM video_sources WHERE location = ?`, [c.video_url]);
        if (existing) {
          console.log('[twitch_clips] Bereits registriert:', c.video_url);
          continue;
        }

        // Quelle anlegen
        console.log('[twitch_clips] Erstelle Quelle für:', c.video_url);
        await run(env,
          `INSERT INTO video_sources
             (streamer_id, kind, location, duration_seconds, permission_ref, notes, verified_at, created_at)
           VALUES (?, 'streamer_file', ?, ?, 'twitch_clip_api', ?, datetime('now'), datetime('now'))`,
          [login, c.video_url, c.duration || 30, `Twitch Clip: ${c.title} (${c.id})`]
        );

        // Clip-Kandidat für Rendering anlegen (Kategorie + Layout mitspeichern)
        // Helix-Clips liefern primaer game_id; game_name notfalls per Lookup nachladen.
        const gameName = c.game_name || await lookupGameName(env, c.game_id, gameNameCache);
        const layout = pickLayout(gameName);
        await run(env,
          `INSERT INTO clips (event_id, streamer_id, status, duration_seconds, source_url, subtitle_style, game_name, layout)
           VALUES (NULL, ?, 'candidate', ?, ?, 'word_pop', ?, ?)`,
          [login, c.duration || 30, c.video_url, gameName || null, layout]
        );

        registered++;
        candidates++;
        console.log('[twitch_clips] Neuer Clip:', c.id, c.title);
      }
    } catch (e) {
      failures++;
      lastError = `${login}: ${e.message}`.slice(0, 300);
      console.error(`Fehler bei Streamer ${login}: ${e.message}`);
    }
  }

  return { registered, clips: totalClips, candidates, failures, lastError };
}
