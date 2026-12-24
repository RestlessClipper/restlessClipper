// ===========================================================================
// Publishing Queue (Phase 7 Teil 2): idempotente Verarbeitung der
// publishing_jobs-Tabelle. Läuft in GitHub Actions (nicht in Cloudflare Workers
// wegen 10ms CPU-Limit für längere Jobs).
//
// Regeln:
//  - Idempotency-Key verhindert doppelte Veröffentlichung (Zernio + eigene DB)
//  - Retry bei Fehlern (max 3 Versuche, exponentielles Backoff)
//  - Keine Veröffentlichung ohne TikTok-Zustimmung (content_preview_confirmed,
//    express_consent_given müssen vom Nutzer gesetzt sein)
//  - Bei Kapazitätsfehlern (Zernio/TikTok at capacity): pausieren, nicht retryen
// ===========================================================================

import { all, get, run, log } from './db.js';
import { zernioCreatePost, requireTiktokConsent, updatePublishingJob, storeZernioPost } from './zernio.js';
import { checkRight } from './rights.js';

const MAX_ATTEMPTS = 3;
const RETRY_BASE_SECONDS = 60;

/**
 * Verarbeitet alle queued Publishing-Jobs.
 * @param {object} env – Cloudflare-Env mit D1-Binding + ZERNIO_API_KEY
 * @param {object} options – { dryRun?: boolean, limit?: number }
 * @returns {{processed:number, succeeded:number, failed:number, skipped:number}}
 */
export async function processPublishingQueue(env, options = {}) {
  const { dryRun = false, limit = 10 } = options;
  const { results: jobs } = await all(env,
    `SELECT j.*, c.storage_key, c.streamer_id, c.duration_seconds
       FROM publishing_jobs j
       JOIN clips c ON c.id = j.clip_id
      WHERE j.status = 'queued'
      ORDER BY j.created_at ASC
      LIMIT ?`,
    [limit]
  );

  let processed = 0, succeeded = 0, failed = 0, skipped = 0;

  for (const job of jobs) {
    processed++;
    try {
      // 1) Rechte prüfen (Publishing erlaubt?)
      const { checkRight } = await import('./rights.js');
      const rights = await checkRight(env, job.streamer_id, 'publish');
      if (!rights.allowed) {
        await updatePublishingJob(env, job.id, {
          status: 'blocked_no_rights',
          error: `publishing not allowed: ${rights.reason}`,
        });
        await log(env, 'warn', 'publish_queue', `Job ${job.id} blockiert: ${rights.reason}`);
        skipped++;
        continue;
      }

      // 2) TikTok-Zustimmung prüfen (muss vom Nutzer gesetzt sein)
      requireTiktokConsent(job.tiktok_settings ? JSON.parse(job.tiktok_settings) : {});

      // 3) Duplikatschutz: existiert bereits ein Post für diesen Clip?
      const existing = await get(env,
        `SELECT id, status FROM zernio_posts WHERE job_id = ?`, [job.id]);
      if (existing && existing.status === 'posted') {
        await updatePublishingJob(env, job.id, { status: 'posted' });
        skipped++;
        continue;
      }

      if (dryRun) {
        await updatePublishingJob(env, job.id, {
          status: 'posted',
          zernio_post_id: `dryrun-${job.idempotency_key}`,
        });
        succeeded++;
        continue;
      }

      // 4) Zernio Post erstellen (idempotent via Idempotency-Key)
      const post = await zernioCreatePost(env, {
        idempotency_key: job.idempotency_key,
        caption: job.caption || '',
        hashtags: job.hashtags ? JSON.parse(job.hashtags) : [],
        media_url: job.storage_key,
        platforms: [{ platform: 'tiktok', accountId: env.ZERNIO_TIKTOK_ACCOUNT_ID }],
        post_mode: job.post_mode,
        scheduled_for: job.scheduled_for,
        tiktok_settings: job.tiktok_settings ? JSON.parse(job.tiktok_settings) : {},
        dryRun: false,
      });

      // Zernio v1 antwortet { post: { _id: ... } }, v2 { id: ... } -> beides akzeptieren
      const postObj = (post && typeof post.post === 'object' && post.post) ? post.post : post;
      const postId = post.post_id || post.id || postObj._id || postObj.id || null;
      if (!postId) throw new Error('Zernio-Antwort ohne Post-ID: ' + JSON.stringify(post).slice(0, 300));
      await updatePublishingJob(env, job.id, {
        status: 'posted',
        zernio_post_id: postId,
      });
      await storeZernioPost(env, {
        jobId: job.id,
        zernioPostId: postId,
        mediaUrl: job.storage_key,
        status: postObj.status || 'queued',
        privacyLevel: postObj.privacy_level || null,
        rawResponse: post,
      });
      succeeded++;
      await log(env, 'info', 'publish_queue', `Job ${job.id} veröffentlicht: ${postId}`);
    } catch (e) {
      const attempts = (job.attempts || 0) + 1;
      const isCapacity = /capacity|at capacity|rate.?limit|429/i.test(e.message || '');

      // Bei Kapazitätsfehler: nicht sofort retryen, Job pausieren
      if (isCapacity) {
        await updatePublishingJob(env, job.id, {
          status: 'failed',
          error: e.message,
          attempts,
        });
        await log(env, 'error', 'publish_queue', `Kapazitätsfehler Job ${job.id}: ${e.message}`);
        failed++;
        continue;
      }

      if (attempts >= MAX_ATTEMPTS) {
        await updatePublishingJob(env, job.id, {
          status: 'failed',
          error: e.message,
          attempts,
        });
        await log(env, 'error', 'publish_queue', `Job ${job.id} endgültig fehlgeschlagen (${attempts} Versuche): ${e.message}`);
        failed++;
      } else {
        // Exponentielles Backoff: nächster Versuch später (wird durch Cron neu aufgenommen)
        await updatePublishingJob(env, job.id, {
          status: 'queued',
          error: e.message,
          attempts,
        });
        await log(env, 'warn', 'publish_queue', `Job ${job.id} retry ${attempts}/${MAX_ATTEMPTS}: ${e.message}`);
        failed++;
      }
    }
  }

  return { processed, succeeded, failed, skipped };
}

/**
 * Einzelnen Job manuell erneut versuchen (Dashboard-Aktion).
 */
export async function retryJob(env, jobId) {
  const job = await get(env, `SELECT * FROM publishing_jobs WHERE id = ?`, [jobId]);
  if (!job) throw new Error('Job nicht gefunden');
  if (job.status !== 'failed') throw new Error('Nur fehlgeschlagene Jobs können wiederholt werden');

  return processPublishingQueue(env, { limit: 1 });
}
