import test from 'node:test';
import assert from 'node:assert/strict';

// Einfacher DB-Mock, der je nach SQL either all() oder first() liefert.
function mockDb({ jobs, rightsResult, zernioPostResult, updateCalls = [] }) {
  return {
    prepare: (sql) => {
      const isJobs = sql.includes('JOIN clips');
      const isRights = sql.includes('permissions');
      const isZernioPost = sql.includes('zernio_posts WHERE job_id');
      const isUpdate = sql.includes('UPDATE publishing_jobs');
      return {
        bind: (...params) => {
          const all = async () => {
            if (isJobs) return { results: jobs || [] };
            return { results: [] };
          };
          const first = async () => {
            if (isRights) return rightsResult || { status: 'publishing_allowed' };
            if (isZernioPost) return zernioPostResult || null;
            return null;
          };
          const run = async () => {
            if (isUpdate) updateCalls.push({ sql, params });
            return {};
          };
          return { all, first, run };
        },
      };
    },
  };
}

test('processPublishingQueue: blockiert ohne Rechte', async () => {
  const { processPublishingQueue } = await import('./publish_queue.js');

  const env = {
    ZERNIO_API_KEY: 'k',
    ZERNIO_TIKTOK_ACCOUNT_ID: 'acc',
    DB: mockDb({
      jobs: [{ id: 1, idempotency_key: 'k', streamer_id: 's', storage_key: 'x', caption: '', hashtags: '[]', tiktok_settings: '{}', post_mode: 'draft', scheduled_for: null, attempts: 0 }],
      rightsResult: { status: 'unchecked' },
    }),
  };

  const res = await processPublishingQueue(env, { limit: 1 });
  assert.equal(res.processed, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.failed, 0);
});

test('processPublishingQueue: dryRun veröffentlicht ohne Zernio-Aufruf', async () => {
  const { processPublishingQueue } = await import('./publish_queue.js');

  const updateCalls = [];
  const env = {
    ZERNIO_API_KEY: 'k',
    ZERNIO_TIKTOK_ACCOUNT_ID: 'acc',
    DB: mockDb({
      jobs: [{ id: 1, idempotency_key: 'k', streamer_id: 's', storage_key: 'x', caption: 'C', hashtags: '[]', tiktok_settings: JSON.stringify({ content_preview_confirmed: true, express_consent_given: true }), post_mode: 'draft', scheduled_for: null, attempts: 0 }],
      rightsResult: { status: 'publishing_allowed' },
      zernioPostResult: null,
      updateCalls,
    }),
  };

  const res = await processPublishingQueue(env, { dryRun: true, limit: 1 });
  assert.equal(res.succeeded, 1);
  assert.equal(res.failed, 0);
  assert.ok(updateCalls.some((u) => u.sql.includes('status = ?')));
});

test('processPublishingQueue: fehlende TikTok-Zustimmung → failed', async () => {
  const { processPublishingQueue } = await import('./publish_queue.js');

  const env = {
    ZERNIO_API_KEY: 'k',
    ZERNIO_TIKTOK_ACCOUNT_ID: 'acc',
    DB: mockDb({
      jobs: [{ id: 1, idempotency_key: 'k', streamer_id: 's', storage_key: 'x', caption: 'C', hashtags: '[]', tiktok_settings: '{}', post_mode: 'draft', scheduled_for: null, attempts: 0 }],
      rightsResult: { status: 'publishing_allowed' },
      zernioPostResult: null,
    }),
  };

  const res = await processPublishingQueue(env, { limit: 1 });
  assert.ok(res.failed >= 1);
});

test('retryJob: nur fehlgeschlagene Jobs', async () => {
  const { retryJob } = await import('./publish_queue.js');
  const env = {
    ZERNIO_API_KEY: 'k',
    ZERNIO_TIKTOK_ACCOUNT_ID: 'acc',
    DB: {
      prepare: (sql) => {
        if (sql.includes('WHERE id = ?')) {
          return { bind: () => ({ first: async () => ({ id: 1, status: 'posted', streamer_id: 's' }) }) };
        }
        return { bind: () => ({ first: async () => null, run: async () => ({}) }) };
      },
    },
  };

  await assert.rejects(retryJob(env, 1), /Nur fehlgeschlagene/);
});
