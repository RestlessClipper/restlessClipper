// ===========================================================================
// Twitch-Integration
// - App Access Token (client_credentials) mit Caching in der settings-Tabelle
// - Get Streams (öffentliche Daten, kein User-Token nötig)
// - GTA-Erkennung über Kategorienamen
//
// Dokumentierte Grenze: EventSub-Webhooks für channel.chat.message benötigen
// eine Autorisierung DURCH den Streamer (channel:bot). Das setzen wir nicht
// voraus. Chat wird anonym über IRC in einem zeitlich begrenzten Job gelesen
// (siehe scripts/chat_collector.mjs).
// ===========================================================================

import { getSetting, setSetting, log } from './db.js';

const TWITCH_OAUTH_URL = 'https://id.twitch.tv/oauth2/token';
const HELIX_BASE = 'https://api.twitch.tv/helix';

// Kategorien, die als GTA gelten (case-insensitive Teilstrings)
const GTA_CATEGORY_PATTERNS = [
  'grand theft auto',
  'gta v',
  'gta 5',
  'gta roleplay',
  'gta rp',
];

export function isGtaCategory(gameName) {
  if (!gameName) return false;
  const g = String(gameName).toLowerCase();
  return GTA_CATEGORY_PATTERNS.some((p) => g.includes(p));
}

/**
 * Holt (oder erneuert) einen App Access Token. Cached in settings.
 * @returns {Promise<{token:string, clientId:string}>}
 */
export async function getAppToken(env) {
  const cached = await getSetting(env, 'twitch.app_token', null);
  const now = Date.now();
  if (cached && cached.token && cached.expires_at > now + 60_000) {
    return { token: cached.token, clientId: env.TWITCH_CLIENT_ID };
  }

  const clientId = env.TWITCH_CLIENT_ID;
  const clientSecret = env.TWITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    const e = new Error('TWITCH_CLIENT_ID/TWITCH_CLIENT_SECRET fehlen');
    e.status = 500;
    throw e;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'client_credentials',
  });

  const res = await fetch(TWITCH_OAUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) {
    const text = await res.text();
    await log(env, 'error', 'twitch', `App-Token fehlgeschlagen: ${res.status}`, null, text.slice(0, 500));
    const e = new Error(`Twitch App-Token Fehler ${res.status}`);
    e.status = 502;
    throw e;
  }
  const data = await res.json();
  const token = data.access_token;
  const expiresAt = now + (data.expires_in || 3600) * 1000;
  await setSetting(env, 'twitch.app_token', { token, expires_at: expiresAt });
  return { token, clientId };
}

async function helix(env, path, params = {}) {
  const { token, clientId } = await getAppToken(env);
  const url = new URL(HELIX_BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), {
    headers: { 'Authorization': `Bearer ${token}`, 'Client-Id': clientId },
  });
  if (res.status === 401) {
    // Token ungültig → Cache verwerfen und einmal erneut versuchen
    await setSetting(env, 'twitch.app_token', { token: null, expires_at: 0 });
    return helix(env, path, params);
  }
  if (res.status === 429) {
    const e = new Error('Twitch Rate-Limit (429) – Backoff nötig');
    e.status = 429;
    throw e;
  }
  if (!res.ok) {
    const text = await res.text();
    await log(env, 'error', 'twitch', `Helix ${path} ${res.status}`, null, text.slice(0, 500));
    const e = new Error(`Twitch Helix ${path} Fehler ${res.status}`);
    e.status = 502;
    throw e;
  }
  return res.json();
}

/**
 * Live-Status für bis zu 100 Logins.
 * @param {string[]} userLogins
 * @returns {Promise<Map<string, object>>} login (lowercase) → Stream-Objekt
 */
export async function getLiveStreams(env, userLogins) {
  const map = new Map();
  if (!userLogins.length) return map;
  const chunks = [];
  for (let i = 0; i < userLogins.length; i += 100) chunks.push(userLogins.slice(i, i + 100));

  for (const chunk of chunks) {
    const data = await helix(env, '/streams', { user_login: chunk, first: 100 });
    for (const s of data.data || []) {
      map.set(String(s.user_login).toLowerCase(), s);
    }
  }
  return map;
}

/**
 * Gleicht Live-Status gegen die DB ab: offene Sessions schließen, neue öffnen,
 * laufende aktualisieren.
 * @returns {Promise<{live:number, started:number, ended:number, gta:number}>}
 */
export async function syncStreamStatuses(env) {
  const { results: streamers } = await env.DB.prepare(
    `SELECT id, display_name FROM streamers WHERE monitoring_enabled = 1 ORDER BY priority`
  ).all();
  if (!streamers.length) return { live: 0, started: 0, ended: 0, gta: 0 };

  const logins = streamers.map((s) => String(s.id).toLowerCase());
  const liveMap = await getLiveStreams(env, logins);

  let liveCount = 0, started = 0, ended = 0, gtaCount = 0;

  for (const st of streamers) {
    const login = String(st.id).toLowerCase();
    const live = liveMap.get(login);

    const open = await env.DB.prepare(
      `SELECT id, external_id, last_seen_live FROM stream_sessions
        WHERE streamer_id = ? AND ended_at IS NULL
        ORDER BY id DESC LIMIT 1`
    ).bind(st.id).first();

    if (live) {
      liveCount++;
      const isGta = isGtaCategory(live.game_name) ? 1 : 0;
      if (isGta) gtaCount++;
      const nowIso = new Date().toISOString();

      if (open && open.external_id === live.id) {
        await env.DB.prepare(
          `UPDATE stream_sessions SET title=?, game_name=?, game_id=?, is_gta=?, viewer_count=?, last_seen_live=?
            WHERE id=?`
        ).bind(live.title, live.game_name, live.game_id, isGta, live.viewer_count, nowIso, open.id).run();
      } else {
        // Vorherige offene Session (anderer Stream) schließen
        if (open) {
          await env.DB.prepare(`UPDATE stream_sessions SET ended_at = COALESCE(last_seen_live, ?) WHERE id=?`)
            .bind(nowIso, open.id).run();
          ended++;
        }
        await env.DB.prepare(
          `INSERT INTO stream_sessions
             (streamer_id, external_id, title, game_name, game_id, is_gta, viewer_count, started_at, last_seen_live)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(st.id, live.id, live.title, live.game_name, live.game_id, isGta, live.viewer_count,
               live.started_at, nowIso).run();
        started++;

        if (isGta) {
          await log(env, 'info', 'twitch', `GTA-Stream erkannt: ${st.display_name}`, live.game_name);
        }
      }
    } else if (open) {
      // Offline: Session schließen
      await env.DB.prepare(`UPDATE stream_sessions SET ended_at = COALESCE(last_seen_live, ?) WHERE id=?`)
        .bind(new Date().toISOString(), open.id).run();
      ended++;
    }
  }

  return { live: liveCount, started, ended, gta: gtaCount };
}
