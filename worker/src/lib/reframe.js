// ===========================================================================
// Reframing / intelligentes Cropping (Phase 5): reine, testbare Logik.
// Die tatsächliche Gesichtserkennung läuft in GitHub Actions (OpenCV/MediaPipe).
// Hier wird aus erkannten Gesichts-/Interessenspositionen ein Crop-Fenster
// berechnet, das dem Subjekt folgt (statt stur die Bildmitte zu nehmen).
// ===========================================================================

const DEFAULT_REFRAIM_CONFIG = {
  target_w: 1080,
  target_h: 1920,
  source_w: 1920,      // typischer 16:9-Stream
  source_h: 1080,
  smoothing: 0.35,      // Glättung zwischen Frames (0 = keine, 1 = sofort)
  dead_zone_px: 80,     // Kamera bewegt sich erst, wenn Subjekt weiter weg ist
  margin: 0.08,         // Abstand vom Bildrand (8%)
};

/**
 * Berechnet einen 9:16-Crop (x,y,w,h) im Quellbild, zentriert auf ein Subjekt.
 *
 * @param {object} p
 * @param {number} p.subjectX   Subjekt-Mittelpunkt X im Quellbild
 * @param {number|null} p.previousX  vorheriger Crop-Mittelpunkt (für Glättung)
 * @param {object} [cfg]
 * @returns {{x:number,y:number,width:number,height:number,centerX:number}}
 */
export function computeCrop({ subjectX, previousX = null }, cfg = null) {
  const c = { ...DEFAULT_REFRAIM_CONFIG, ...(cfg || {}) };

  // Crop-Höhe = volle Quellhöhe (wir schneiden horizontal)
  const cropH = c.source_h;
  // Crop-Breite aus Ziel-Seitenverhältnis: w/h = 1080/1920 = 0.5625
  let cropW = Math.round(cropH * (c.target_w / c.target_h));
  if (cropW > c.source_w) cropW = c.source_w;

  // Subjekt-Ziel-X, begrenzt auf gültigen Bereich
  const minX = 0;
  const maxX = c.source_w - cropW;
  let targetX = clamp(minX, maxX, Math.round(subjectX - cropW / 2));

  // Dead Zone: bei kleinen Änderungen nicht springen (weniger Kamera-Wackeln)
  let centerX;
  if (previousX !== null && Math.abs(targetX - previousX) < c.dead_zone_px) {
    centerX = previousX;
  } else if (previousX !== null) {
    // Glättung
    centerX = Math.round(previousX + (targetX - previousX) * c.smoothing);
  } else {
    centerX = targetX;
  }
  centerX = clamp(minX, maxX, centerX);

  return {
    x: centerX,
    y: 0,
    width: cropW,
    height: cropH,
    centerX,
  };
}

/**
 * Wählt aus mehreren Subjekten (z.B. Streamer-Facecam + Spielgeschehen) das
 * wichtigste aus. Priorität: Facecam > Spielgeschehen (für Gaming-Clips).
 *
 * @param {Array<{type:'face'|'game', x:number, confidence:number}>} subjects
 * @param {object} [cfg]
 */
export function pickPrimarySubject(subjects) {
  if (!subjects || !subjects.length) return null;
  // Zuerst Gesichter mit höchster Confidence, sonst Spielgeschehen
  const faces = subjects.filter((s) => s.type === 'face');
  const pool = faces.length ? faces : subjects;
  return pool.reduce((best, s) => (s.confidence > (best?.confidence ?? -1) ? s : best), null);
}

/**
 * Batch: erzeugt Crop-Fenster für eine Frame-Sequenz (mit Glättung über Zeit).
 * @param {Array<{ts:string, subjects:Array}>} frames
 * @param {object} [cfg]
 */
export function computeCropTrack(frames, cfg = null) {
  let previousX = null;
  const track = [];
  for (const f of frames) {
    const primary = pickPrimarySubject(f.subjects);
    if (!primary) {
      track.push({ ts: f.ts, crop: previousX === null ? null : { centerX: previousX } });
      continue;
    }
    const crop = computeCrop({ subjectX: primary.x, previousX }, cfg);
    previousX = crop.centerX;
    track.push({ ts: f.ts, crop });
  }
  return track;
}

/**
 * Erzeugt ein ffmpeg crop-Filter-String für ein Crop-Fenster.
 * @param {{x:number,y:number,width:number,height:number}} crop
 */
export function cropFilter(crop) {
  return `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`;
}

/**
 * Vollständiger 9:16-Reframing-Filter (crop + scale).
 */
export function reframeFilter(crop, cfg = null) {
  const c = { ...DEFAULT_REFRAIM_CONFIG, ...(cfg || {}) };
  return `${cropFilter(crop)},scale=${c.target_w}:${c.target_h}:flags=lanczos`;
}

function clamp(min, max, v) {
  return Math.max(min, Math.min(max, v));
}
