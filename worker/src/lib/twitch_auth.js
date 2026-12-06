// ===========================================================================
// Twitch User-Authorisierung (Phase 4.5)
//
// Der Scope `clips:edit` gehört zum Konto des Nutzers, der ihn erteilt.
// Mit DEINEM User-Token können Clipas für jeden Kanal erstellt werden,
// solange der Kanal Clips aktiviert hat (das ist Standard bei allen großen
// Streamern). One-Time-Authorization, danach läuft es automatisch per
// Refresh-Token.
// ===========================================================================

import { get, run } from './db.js';

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const SCOPE = 'clips:edit';

/** Redirect, den du in der Twitch-App als zweite URL eintragen musst. */
export function oauthRedirect(env) {
  return env.TWITCH_OAUTH_REDIRECT || 'https://gta-clipping-api.gta-clipping-worker.workers.dev/api/twitch/auth/callback';
}

/** Baut die Authorisierungs-URL, die du EINMAL im Browser öffnest. */
export function buildOAuthUrl(env) {
  const url = new URL('https://id.twitch.tv/oauth2/authorize');
  url.searchParams.set('client_id', env.TWITCH_CLIENT_ID);
  url.searchParams.set('redirect_uri', oauthRedirect(env));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  return url.toString();
}

async function storeUserToken(env, data) {
  const expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  const payload = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || null,
    expires_at: expiresAt,
  };
  await run(env,
    `INSERT INTO settings (key, value, updated_at) VALUES ('twitch.user_token', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [JSON.stringify(payload)]);
  return payload;
}

/** Tauscht den OAuth-Code gegen Access- und Refresh-Token. */
export async function exchangeCode(env, code) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID,
      client_secret: env.TWITCH_CLIENT_SECRET,
      code,
      grant_type: 'authorization_code',
      redirect_uri: oauthRedirect(env),
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Twitch Code-Tausch fehlgeschlagen ${res.status}: ${text.slice(0, 300)}`);
  }
  return storeUserToken(env, await res.json());
}

async function refreshUserToken(env, refreshToken) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID,
      client_secret: env.TWITCH_CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Twitch Refresh fehlgeschlagen ${res.status}: ${text.slice(0, 300)}`);
  }
  return storeUserToken(env, await res.json());
}

/**
 * Liefert einen gültigen User-Access-Token (refresht bei Bedarf).
 * Wirft, wenn der Nutzer noch nie autorisiert hat.
 */
export async function getUserToken(env) {
  const row = await get(env, `SELECT value FROM settings WHERE key = 'twitch.user_token'`);
  if (!row || !row.value) {
    const e = new Error('TWITCH_USER_AUTH_MISSING');
    e.status = 401;
    throw e;
  }
  const data = JSON.parse(row.value);
  if (data.expires_at > Date.now() + 60_000) return data.access_token;
  if (!data.refresh_token) {
    const e = new Error('TWITCH_USER_AUTH_EXPIRED');
    e.status = 401;
    throw e;
  }
  const fresh = await refreshUserToken(env, data.refresh_token);
  return fresh.access_token;
}

/** Status fürs Dashboard: ist der Nutzer autorisiert? */
export async function getUserAuthStatus(env) {
  const row = await get(env, `SELECT value FROM settings WHERE key = 'twitch.user_token'`);
  if (!row || !row.value) return { authorized: false };
  const d = JSON.parse(row.value);
  return { authorized: true, expires_at: new Date(d.expires_at).toISOString(), can_refresh: !!d.refresh_token };
}
