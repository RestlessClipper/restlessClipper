import test from 'node:test';
import assert from 'node:assert/strict';

// Minimaler fetch-Mock für Zernio-Tests
const calls = [];
function makeFetch(handler) {
  calls.push(handler);
  return async (url, opts = {}) => handler(url, opts);
}

function envWith(key = 'test-key-123', base = 'https://api.zernio.com/v1') {
  return { ZERNIO_API_KEY: key, ZERNIO_API_BASE: base, ZERNIO_TIKTOK_ACCOUNT_ID: 'acc-1' };
}

// ---------------------------------------------------------------------------
// requireTiktokConsent: darf nicht hardcoden
// ---------------------------------------------------------------------------
import { requireTiktokConsent } from './zernio.js';

test('requireTiktokConsent: wirft Fehler wenn content_preview_confirmed fehlt', () => {
  assert.throws(() => requireTiktokConsent({}), /content_preview_confirmed/);
});

test('requireTiktokConsent: wirft Fehler wenn express_consent_given fehlt', () => {
  assert.throws(() => requireTiktokConsent({ content_preview_confirmed: true }), /express_consent_given/);
});

test('requireTiktokConsent: akzeptiert wenn beide true', () => {
  assert.equal(requireTiktokConsent({ content_preview_confirmed: true, express_consent_given: true }), true);
});

test('requireTiktokConsent: gibt false nicht als true', () => {
  assert.throws(() => requireTiktokConsent({ content_preview_confirmed: false, express_consent_given: true }), /content_preview_confirmed/);
});

// ---------------------------------------------------------------------------
// zernioPresign: ruft korrekten Endpunkt auf
// ---------------------------------------------------------------------------
test('zernioPresign: POST /media/presign mit korrektem Body', async () => {
  const { zernioPresign } = await import('./zernio.js');
  let capturedUrl, capturedBody, capturedHeaders;
  globalThis.fetch = async (url, opts) => {
    capturedUrl = url;
    capturedBody = opts.body;
    capturedHeaders = opts.headers;
    return { ok: true, json: async () => ({ uploadUrl: 'https://upload.example', publicUrl: 'https://public.example', key: 'k1', expiresIn: 3600 }) };
  };

  const env = envWith();
  const res = await zernioPresign(env, { filename: 'clip.mp4', contentType: 'video/mp4', size: 1000 });

  assert.equal(capturedUrl, `${env.ZERNIO_API_BASE}/media/presign`);
  assert.equal(capturedHeaders.Authorization, `Bearer ${env.ZERNIO_API_KEY}`);
  assert.equal(JSON.parse(capturedBody).filename, 'clip.mp4');
  assert.equal(res.uploadUrl, 'https://upload.example');
  assert.equal(res.key, 'k1');
});

// ---------------------------------------------------------------------------
// zernioCreatePost: setzt tiktokSettings nur wenn explizit gegeben
// ---------------------------------------------------------------------------
test('zernioCreatePost: sendet tiktokSettings nur wenn gegeben', async () => {
  const { zernioCreatePost } = await import('./zernio.js');
  let capturedBody, capturedHeaders;
  globalThis.fetch = async (url, opts) => {
    capturedBody = JSON.parse(opts.body);
    capturedHeaders = opts.headers;
    return { ok: true, json: async () => ({ post_id: 'p1', status: 'queued' }) };
  };

  const env = envWith();
  const res = await zernioCreatePost(env, {
    idempotency_key: 'key-1',
    caption: 'Test Caption',
    hashtags: ['#gta'],
    media_url: 'https://public.example/clip.mp4',
    platforms: [{ platform: 'tiktok', accountId: 'acc-1' }],
    post_mode: 'draft',
    tiktok_settings: { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true },
  });

  assert.equal(capturedHeaders['Idempotency-Key'], 'key-1');
  assert.equal(capturedBody.content, 'Test Caption');
  assert.equal(capturedBody.hashtags[0], '#gta');
  assert.equal(capturedBody.isDraft, true);
  assert.ok(!capturedBody.tiktokSettings || capturedBody.tiktokSettings.content_preview_confirmed !== true,
    'content_preview_confirmed darf nicht hardcodiert true sein');
  assert.ok(capturedBody.tiktokSettings && capturedBody.tiktokSettings.privacy_level === 'PUBLIC_TO_EVERYONE',
    'explizit gegebene tiktokSettings werden weitergeleitet');
  assert.equal(res.post_id, 'p1');
});

// ---------------------------------------------------------------------------
// zernioCreatePost: 409 ist idempotent
// ---------------------------------------------------------------------------
test('zernioCreatePost: 409 wird als idempotent behandelt', async () => {
  const { zernioCreatePost } = await import('./zernio.js');
  globalThis.fetch = async () => ({ status: 409, json: async () => ({ post_id: 'p_existing' }) });

  const env = envWith();
  const res = await zernioCreatePost(env, { idempotency_key: 'key-dup', caption: 'x' });
  assert.equal(res.idempotent, true);
  assert.equal(res.post_id, 'p_existing');
});

// ---------------------------------------------------------------------------
// createPublishingJob & updatePublishingJob (mocked DB)
// ---------------------------------------------------------------------------
test('createPublishingJob: erstellt Job mit Status queued', async () => {
  const { createPublishingJob } = await import('./zernio.js');
  const runCalls = [];
  const env = {
    ...envWith(),
    DB: {
      prepare: (sql) => ({
        bind: (...p) => { runCalls.push({ sql, p }); return { run: async () => ({ meta: { last_row_id: 7 } }) }; },
      }),
    },
  };

  const id = await createPublishingJob(env, { clipId: 5, idempotencyKey: 'k', mode: 'B', postMode: 'live', scheduledFor: '2026-12-01T19:00:00Z' });
  assert.equal(id, 7);
  assert.ok(runCalls[0].sql.includes('INSERT INTO publishing_jobs'));
  assert.equal(runCalls[0].p[0], 5);
  assert.equal(runCalls[0].p[1], 'B');
});

// ---------------------------------------------------------------------------
// handleZernioWebhook: idempotent bei doppeltem post_id
// ---------------------------------------------------------------------------
test('handleZernioWebhook: bestehende post_id wird als idempotent erkannt', async () => {
  const { handleZernioWebhook } = await import('./zernio.js');
  // Mock: get liefert bereits einen Eintrag → idempotent
  const env = {
    ...envWith(),
    DB: {
      prepare: (sql) => {
        if (sql.includes('SELECT id, job_id FROM zernio_posts WHERE zernio_post_id')) {
          return {
            bind: (...p) => ({
              first: async () => ({ id: 1, job_id: 5 }),
              run: async () => ({}),
            }),
          };
        }
        return { bind: () => ({ first: async () => null, run: async () => ({}) }) };
      },
    },
  };

  const r = await handleZernioWebhook(env, { post_id: 'p1', status: 'posted' });
  assert.equal(r.processed, false);
  assert.equal(r.reason, 'idempotent');
  assert.equal(r.job_id, 5);
});

test('handleZernioWebhook: neue post_id wird verarbeitet', async () => {
  const { handleZernioWebhook } = await import('./zernio.js');
  // Mock: get liefert null → neuer Eintrag
  const env = {
    ...envWith(),
    DB: {
      prepare: (sql) => {
        return {
          bind: (...p) => ({
            first: async () => null,
            run: async () => ({}),
          }),
        };
      },
    },
  };

  const r = await handleZernioWebhook(env, { post_id: 'p_new', status: 'posted' });
  assert.equal(r.processed, true);
  assert.equal(r.post_id, 'p_new');
});
