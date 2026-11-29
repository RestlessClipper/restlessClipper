// ===========================================================================
// Performance-Analyse (Phase 8): Statistiken und Auswertung.
// Läuft in GitHub Actions (Zernio Analytics API, keine lokalen Daten).
//
// Regeln (Anforderung 19):
//  - Nur Daten über erlaubte Schnittstellen (Zernio, Twitch)
//  - Keine erfundenen Statistiken
//  - Modellversionierung, nachvollziehbare Änderungen
//  - Kein unkontrolliertes automatisches Training
// ===========================================================================

import { all, run, get } from './db.js';

/**
 * Performance-Metriken für einen Post speichern.
 * Wird vom Cron-Job aufgerufen (Zernio API abfragen).
 * @param {object} env
 * @param {object} p – {zernio_post_id, clip_id, fetched_at, views, likes, comments, shares, watch_time_avg, retention_pct, raw}
 * @returns {Promise<number>} ID der eingefügten Zeile
 */
export async function storePerformance(env, p) {
  if (!p.zernio_post_id) throw new Error('zernio_post_id required');
  const res = await run(env,
    `INSERT INTO performance_metrics (zernio_post_id, clip_id, fetched_at, views, likes, comments, shares, watch_time_avg, retention_pct, raw, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [p.zernio_post_id, p.clip_id || null, p.fetched_at || new Date().toISOString(),
     p.views ?? null, p.likes ?? null, p.comments ?? null, p.shares ?? null,
     p.watch_time_avg ?? null, p.retention_pct ?? null, JSON.stringify(p.raw || {})]
  );
  return res.meta.last_row_id;
}

/**
 * Holt die Performance-Daten für einen Clip (mit Zernio-Post).
 * @param {object} env
 * @param {number} clipId
 * @returns {Promise<{metrics:Array, summary:object}>}
 */
export async function getClipPerformance(env, clipId) {
  const { results: metrics } = await all(env,
    `SELECT pm.*, zp.zernio_post_id, zp.status AS post_status
       FROM performance_metrics pm
       JOIN zernio_posts zp ON zp.zernio_post_id = pm.zernio_post_id
      WHERE pm.clip_id = ?
      ORDER BY pm.fetched_at DESC`,
    [clipId]
  );

  // Zusammenfassung: letzte Messung als Referenz
  const latest = metrics.length ? metrics[0] : null;
  const summary = latest
    ? {
        views: latest.views,
        likes: latest.likes,
        comments: latest.comments,
        shares: latest.shares,
        watch_time_avg: latest.watch_time_avg,
        retention_pct: latest.retention_pct,
        fetched_at: latest.fetched_at,
      }
    : null;

  return { metrics, summary };
}

/**
 * Holt die Performance aller Clips (Dashboard-Bereich 4).
 * @param {object} env
 * @returns {Promise<Array>}
 */
export async function getAllPerformance(env) {
  const { results } = await all(env,
    `SELECT pm.*, c.streamer_id, s.display_name, c.duration_seconds, c.status AS clip_status
       FROM performance_metrics pm
       JOIN clips c ON c.id = pm.clip_id
       JOIN streamers s ON s.id = c.streamer_id
      ORDER BY pm.fetched_at DESC
      LIMIT 200`
  );
  return results;
}

/**
 * Performance pro Streamer (für Streamer-Vergleich).
 * @param {object} env
 * @returns {Promise<Array>}
 */
export async function getPerformanceByStreamer(env) {
  const { results } = await all(env,
    `SELECT s.id, s.display_name,
            COUNT(pm.id) AS post_count,
            SUM(pm.views) AS total_views,
            SUM(pm.likes) AS total_likes,
            SUM(pm.comments) AS total_comments,
            SUM(pm.shares) AS total_shares,
            AVG(pm.watch_time_avg) AS avg_watch_time,
            AVG(pm.retention_pct) AS avg_retention
       FROM streamers s
       LEFT JOIN clips c ON c.streamer_id = s.id
       LEFT JOIN performance_metrics pm ON pm.clip_id = c.id
      GROUP BY s.id, s.display_name
      ORDER BY total_views DESC NULLS LAST`
  );
  return results;
}

/**
 * Vergleich Hype-Score vs. tatsächliche Performance (Scoring-Optimierung).
 * @param {object} env
 * @returns {Promise<Array>}
 */
export async function getHypeVsPerformance(env) {
  const { results } = await all(env,
    `SELECT e.id AS event_id, e.event_type, es.hype_score,
            pm.views, pm.likes, pm.comments, pm.shares,
            s.display_name AS streamer_name
       FROM detected_events e
       JOIN event_scores es ON es.event_id = e.id
       JOIN clips c ON c.event_id = e.id
       JOIN streamers s ON s.id = e.streamer_id
       JOIN performance_metrics pm ON pm.clip_id = c.id
      WHERE es.hype_score IS NOT NULL
      ORDER BY pm.views DESC NULLS LAST`
  );
  return results;
}

/**
 * Modellversionierung: legt eine neue Scoring-Version an (nur manuell, kein Auto-Training).
 * @param {object} env
 * @param {object} p – {scoring_version, weights, rationale, changed_by}
 * @returns {Promise<number>}
 */
export async function recordScoringVersion(env, p) {
  if (!p.scoring_version) throw new Error('scoring_version required');
  const res = await run(env,
    `INSERT INTO scoring_versions (version, weights, rationale, changed_by, created_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(version) DO UPDATE SET
       weights = excluded.weights,
       rationale = excluded.rationale,
       changed_by = excluded.changed_by`,
    [p.scoring_version, JSON.stringify(p.weights || {}), p.rationale || null, p.changed_by || null]
  );
  return res.meta.last_row_id;
}

/**
 * Holt alle Scoring-Versionen (für nachvollziehbare Änderungen).
 * @param {object} env
 * @returns {Promise<Array>}
 */
export async function getScoringVersions(env) {
  const { results } = await all(env, `SELECT * FROM scoring_versions ORDER BY created_at DESC LIMIT 50`);
  return results;
}

/**
 * Vergleich alter vs. neuer Scoring-Gewichtung auf historischen Events.
 * @param {object} env
 * @param {string} oldVersion
 * @param {string} newVersion
 * @returns {Promise<Array>}
 */
export async function compareScoringVersions(env, oldVersion, newVersion) {
  const oldWeights = await get(env, `SELECT weights FROM scoring_versions WHERE version = ?`, [oldVersion]);
  const newWeights = await get(env, `SELECT weights FROM scoring_versions WHERE version = ?`, [newVersion]);
  return { old_weights: oldWeights ? JSON.parse(oldWeights.weights) : null,
           new_weights: newWeights ? JSON.parse(newWeights.weights) : null };
}

// Tabelle für Scoring-Versionen (wird ins Schema aufgenommen)
export const scoringVersionsSchema = `
CREATE TABLE IF NOT EXISTS scoring_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  version     TEXT NOT NULL UNIQUE,          -- z.B. 'hype-v2'
  weights     TEXT,                          -- JSON
  rationale   TEXT,
  changed_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
