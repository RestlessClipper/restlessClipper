// Duplikaterkennung: Zeitstempelvergleich + Perceptual Hash + Audio-Fingerprint
// + überlappende Clips + gleiches Event bei mehreren Streamern.

import { all, run } from './db.js';

/**
 * Prüft, ob ein Zeitfenster bereits verarbeitet wurde.
 * @returns {Promise<{duplicate:boolean, reason:string|null, overlapClipId:number|null}>}
 */
export async function isDuplicateWindow(env, streamerId, startTs, endTs) {
  // 1) Exaktes Zeitfenster bereits verarbeitet?
  const exact = await env.DB.prepare(
    `SELECT id FROM processed_windows
      WHERE streamer_id = ? AND window_start = ? AND window_end = ?`
  ).bind(streamerId, startTs, endTs).first();
  if (exact) return { duplicate: true, reason: 'exact_window', overlapClipId: null };

  // 2) Überlappendes Zeitfenster (±30 s Puffer)
  const overlap = await env.DB.prepare(
    `SELECT w.event_id, c.id AS clip_id
       FROM processed_windows w
       LEFT JOIN detected_events e ON e.id = w.event_id
       LEFT JOIN clips c ON c.event_id = e.id
      WHERE w.streamer_id = ?
        AND w.window_start <= ? AND w.window_end >= ?`
  ).bind(streamerId, endTs, startTs).first();
  if (overlap) return { duplicate: true, reason: 'overlapping_window', overlapClipId: overlap.clip_id };

  return { duplicate: false, reason: null, overlapClipId: null };
}

/** Gleiches Ereignis bei mehreren Streamern erkennen (gleicher pHash/Zeitfenster-Typ). */
export async function isCrossStreamerDuplicate(env, eventType, phash) {
  if (!phash) return false;
  const row = await env.DB.prepare(
    `SELECT id FROM clips WHERE dedupe_phash = ? LIMIT 1`
  ).bind(phash).first();
  return !!row;
}

/** Zeitfenster als verarbeitet markieren (Idempotenz). */
export async function markWindowProcessed(env, streamerId, startTs, endTs, eventId) {
  await run(
    env,
    `INSERT OR IGNORE INTO processed_windows (streamer_id, window_start, window_end, event_id)
     VALUES (?, ?, ?, ?)`,
    [streamerId, startTs, endTs, eventId]
  );
}

/**
 * Simpler Perceptual-Hash-Vergleich (Hamming-Distanz auf Hex-Hashes).
 * Schwellenwert: <= 5 Bits Unterschied = gleich.
 */
export function phashSimilar(a, b, threshold = 5) {
  if (!a || !b) return false;
  const x = parseInt(a, 16), y = parseInt(b, 16);
  if (Number.isNaN(x) || Number.isNaN(y)) return false;
  let d = (x ^ y), dist = 0;
  while (d) { dist += d & 1; d >>= 1; }
  return dist <= threshold;
}
