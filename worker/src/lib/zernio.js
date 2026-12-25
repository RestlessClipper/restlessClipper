// ===========================================================================
// Zernio API Client (Phase 7): einziger Publishing-Anbieter (TikTok).
// Wichtige Regel: content_preview_confirmed und express_consent_given dürfen
// nicht vom System voreingestellt werden – sie müssen vom TikTok-Kontoinhaber
// erteilt sein. Sie werden daher als Parameter erwartet, nicht als Default.
// ===========================================================================

import { all, get, run, log } from './db.js';

/**
 * Zernio API Basis-URL und Konfiguration.
 * API-Key kommt ausschließlich aus Wrangler-Secrets (ZERNIO_API_KEY).
 */
function zernioBase(env) {
  return env.ZERNIO_API_BASE || 'https://zernio.com/api/v1';
}

function zernioHeaders(env) {
  return {
    'Authorization': `Bearer ${env.ZERNIO_API_KEY}`,
    'Content-Type': 'application/json',
  };
}

/**
 * Presigned Upload-URL abfragen (Schritt 1 des Media Uploads).
 * @param {object} env
 * @param {string} filename
 * @param {string} contentType
 * @param {number|null} size
 * @returns {{uploadUrl:string, publicUrl:string, key:string, expiresIn:number}}
 */
export async function zernioPresign(env, { filename, contentType, size }) {
  if (!env.ZERNIO_API_KEY) throw new Error('ZERNIO_API_KEY fehlt');

  const body = { filename, contentType, ...(size ? { size } : {}) };
  const res = await fetch(`${zernioBase(env)}/media/presign`, {
    method: 'POST',
    headers: zernioHeaders(env),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    await log(env, 'error', 'zernio', `Presign fehlgeschlagen ${res.status}`, null, text.slice(0, 500));
    throw new Error(`Zernio Presign Fehler ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

/**
 * Datei direkt zum Presigned URL hochladen (PUT).
 * @param {string} uploadUrl
 * @param {Buffer|Uint8Array} fileBuffer
 * @param {string} contentType
 */
export async function zernioUploadFile(uploadUrl, fileBuffer, contentType) {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: fileBuffer,
  });
  if (!res.ok) {
    throw new Error(`Zernio Upload Fehler ${res.status}`);
  }
  return true;
}

/**
 * TikTok-Post erstellen (Schritt 2).
 * WICHTIG: content_preview_confirmed und express_consent_given müssen true sein,
 * weil der Kontoinhaber sie erteilt hat. Wir setzen sie NIEMALS auf true ohne
 * explizite Anforderung des Nutzers.
 *
 * @param {object} env
 * @param {object} job – {clip_id, idempotency_key, post_mode, mode, tiktok_settings?, caption, hashtags, media_url, scheduled_for}
 * @returns {object} Zernio Post-Response
 */
export async function zernioCreatePost(env, job) {
  if (!env.ZERNIO_API_KEY) throw new Error('ZERNIO_API_KEY fehlt');

  const { caption, hashtags = [], media_url, platforms, schedule_for, dryRun = false } = job;

  // TikTok-Settings: nur vom Nutzer explizit gesetzt, keine Voreinstellung
  const tiktokSettings = {
    ...(job.tiktok_settings || {}),
    // content_preview_confirmed und express_consent_given dürfen NICHT hardcodiert werden
  };

  const body = {
    content: caption || '',
    hashtags,
    mediaItems: media_url ? [{ url: media_url, type: 'video' }] : [],
    platforms: platforms || [{ platform: 'tiktok', accountId: env.ZERNIO_TIKTOK_ACCOUNT_ID }],
    ...(schedule_for ? { scheduledFor: schedule_for } : {}),
    ...(job.post_mode === 'draft' ? { isDraft: true } : { publishNow: true }),
    ...(dryRun ? { dryRun: true } : {}),
    ...(Object.keys(tiktokSettings).length ? { tiktokSettings } : {}),
    ...(job.idempotency_key ? {} : {}), // Idempotency-Key wird als Header gesendet
  };

  const headers = { ...zernioHeaders(env) };
  if (job.idempotency_key) headers['Idempotency-Key'] = job.idempotency_key;

  const res = await fetch(`${zernioBase(env)}/posts`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (res.status === 409) {
    // Idempotent: bereits existiert
    const existing = await res.json();
    return { ...existing, idempotent: true };
  }
  if (!res.ok) {
    const text = await res.text();
    await log(env, 'error', 'zernio', `Post fehlgeschlagen ${res.status}`, null, text.slice(0, 500));
    throw new Error(`Zernio Post Fehler ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

/**
 * Liste aller mit dem API-Key verbundenen Zernio-Accounts.
 * Gibt die Feldgruppe [{ _id, platform, platformUserId, username, status, ... }] zurück.
 */
export async function zernioListAccounts(env) {
  if (!env.ZERNIO_API_KEY) throw new Error('ZERNIO_API_KEY fehlt');
  const res = await fetch(`${env.ZERNIO_API_BASE || 'https://zernio.com/api/v1'}/accounts`, {
    headers: {
      'Authorization': `Bearer ${env.ZERNIO_API_KEY}`,
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Zernio Accounts Fehler ${res.status}: ${text.slice(0, 500)}`);
  }
  return res.json();
}

/**
 * Post-Status abrufen.
 */
export async function zernioGetPost(env, postId) {
  const res = await fetch(`${zernioBase(env)}/posts/${postId}`, {
    headers: zernioHeaders(env),
  });
  if (!res.ok) throw new Error(`Zernio Get Post Fehler ${res.status}`);
  return res.json();
}

/**
 * Validiert, ob die erforderlichen TikTok-Zustimmungen vorhanden sind.
 * Wirft Fehler, wenn content_preview_confirmed oder express_consent_given fehlen.
 * @param {object} tiktokSettings
 */
export function requireTiktokConsent(tiktokSettings = {}) {
  const missing = [];
  if (tiktokSettings.content_preview_confirmed !== true) missing.push('content_preview_confirmed');
  if (tiktokSettings.express_consent_given !== true) missing.push('express_consent_given');
  if (missing.length) {
    const e = new Error(`TikTok-Zustimmung fehlt: ${missing.join(', ')}`);
    e.status = 403;
    e.code = 'missing_tiktok_consent';
    throw e;
  }
  return true;
}

/**
 * Speichert einen Publishing-Job und gibt die Job-ID zurück.
 */
export async function createPublishingJob(env, { clipId, idempotencyKey, mode = 'A', postMode = 'draft', scheduledFor, caption = null, hashtags = null, tiktokSettings = null }) {
  const asJson = (v) => (v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v)));
  const res = await run(env,
    `INSERT INTO publishing_jobs (clip_id, mode, post_mode, idempotency_key, status, scheduled_for, caption, hashtags, tiktok_settings)
     VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
    [clipId, mode, postMode, idempotencyKey, scheduledFor || null, caption, asJson(hashtags), asJson(tiktokSettings)]
  );
  return res.meta.last_row_id;
}

/**
 * Aktualisiert den Status eines Publishing-Jobs.
 */
export async function updatePublishingJob(env, jobId, { status, zernioPostId, error, mediaUrl, attempts }) {
  const sets = ['status = ?', 'updated_at = datetime(\'now\')'];
  const params = [status];
  if (zernioPostId !== undefined) { sets.push('zernio_post_id = ?'); params.push(zernioPostId); }
  if (error !== undefined) { sets.push('last_error = ?'); params.push(error); }
  if (mediaUrl !== undefined) { sets.push('media_url = ?'); params.push(mediaUrl); }
  if (attempts !== undefined) { sets.push('attempts = ?'); params.push(attempts); }
  params.push(jobId);
  await run(env, `UPDATE publishing_jobs SET ${sets.join(', ')} WHERE id = ?`, params);
}

/**
 * Speichert einen Zernio-Post-Eintrag.
 */
export async function storeZernioPost(env, { jobId, zernioPostId, mediaUrl, status, privacyLevel, rawResponse }) {
  await run(env,
    `INSERT INTO zernio_posts (job_id, zernio_post_id, media_url, status, privacy_level, raw_response, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(zernio_post_id) DO UPDATE SET
       status = excluded.status,
       privacy_level = excluded.privacy_level,
       raw_response = excluded.raw_response,
       updated_at = datetime('now')`,
    [jobId, zernioPostId, mediaUrl, status, privacyLevel, JSON.stringify(rawResponse || {})]
  );
}

/**
 * Verarbeitet einen Zernio-Webhook (Post-Status-Update).
 * Idempotent: gleicher Webhook wird nicht doppelt verarbeitet.
 * @param {object} env
 * @param {object} webhook – {post_id, status, privacy_level, raw_response}
 * @returns {{processed:boolean, job_id?:number}}
 */
export async function handleZernioWebhook(env, webhook) {
  const w = webhook || {};
  // Zernio v1 Envelope: { event: 'post.published', post: { id, status, platforms: [...] } }
  // Flach (Legacy/Test): { post_id, status, privacy_level, raw_response }
  const postObj = (w.post && typeof w.post === 'object') ? w.post : null;
  const postId = w.post_id || (postObj && (postObj.id || postObj._id)) || null;
  if (!postId) return { processed: false, reason: 'missing post_id' };

  const event = w.event || w.type || '';
  let status = w.status || (postObj && postObj.status) || null;
  if (!status && event) {
    if (event === 'post.published' || event === 'post.platform.published') status = 'published';
    else if (event === 'post.failed' || event === 'post.platform.failed') status = 'failed';
    else if (event === 'post.partial') status = 'partial';
    else if (event === 'post.cancelled') status = 'cancelled';
  }
  // Optionale Details aus der Envelope (Plattform-Status / URL)
  const platforms = (postObj && Array.isArray(postObj.platforms)) ? postObj.platforms : null;
  const platform = platforms && platforms[0] ? platforms[0] : null;
  if (!status && platform && platform.status) status = platform.status;
  const privacy_level = w.privacy_level || (platform && platform.privacyLevel) || null;
  const raw_response = w.raw_response || w;

  const existing = await get(env, `SELECT id, job_id FROM zernio_posts WHERE zernio_post_id = ?`, [postId]);
  if (existing) {
    // Bereits verarbeitet → idempotent (Status aktualisieren)
    await storeZernioPost(env, {
      jobId: existing.job_id,
      zernioPostId: postId,
      mediaUrl: null,
      status: status || 'unknown',
      privacyLevel: privacy_level || null,
      rawResponse: raw_response,
    });
    return { processed: false, job_id: existing.job_id, reason: 'idempotent', status };
  }

  // Neuen Eintrag anlegen (Job-ID kann später verknüpft werden)
  await storeZernioPost(env, {
    jobId: null,
    zernioPostId: postId,
    mediaUrl: null,
    status: status || 'unknown',
    privacyLevel: privacy_level || null,
    rawResponse: raw_response,
  });
  return { processed: true, post_id: postId, status };
}
