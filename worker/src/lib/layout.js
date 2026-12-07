// ===========================================================================
// Layout-Auswahl (Phase 5): Welches 9:16-Layout passt zu einem Clip?
//
// Regeln:
//  - "Just Chatting" & Co.  → 'facecam'  (Facecam füllt das ganze Bild)
//  - Gaming / Reaktionen    → 'split'    (Facecam oben, Bildschirm unten)
//  - Unbekannte Kategorie   → 'split'    (sicherer Default)
//
// Die Kategorie kommt von Twitch Helix (`game_name`), z.B.
// "Grand Theft Auto V", "Just Chatting", "IRL", "Sports".
// ===========================================================================

// Kategorien ohne Spielgeschehen: nur Person / Gerede
const CAMERA_ONLY_CATEGORIES = [
  'just chatting',
  'irl',
  'talk shows',
  'politics',
  'asmr',
  'music',
  'dj',
  'cooking',
  'podcast',
  'sports',
  'esports talk',
];

/**
 * @param {string} gameName - Twitch-Kategorie, z.B. "Grand Theft Auto V"
 * @returns {'facecam'|'split'}
 */
export function pickLayout(gameName) {
  const g = String(gameName || '').toLowerCase().trim();
  const cameraOnly = CAMERA_ONLY_CATEGORIES.some(
    (c) => g === c || g.startsWith(c + ' ')
  );
  return cameraOnly ? 'facecam' : 'split';
}

/**
 * Berechnet die Teil-Bereiche eines Split-Layouts (1080x1920).
 * Facecam oben, Bildschirm unten, Captions dazwischen.
 */
export function splitRegions(cfg = {}) {
  const W = cfg.width ?? 1080;
  const H = cfg.height ?? 1920;
  const facecamPct = cfg.facecam_pct ?? 0.42;
  const gapPct = cfg.gap_pct ?? 0.03;

  const facecamH = Math.round(H * facecamPct);
  const gapH = Math.round(H * gapPct);
  const screenY = facecamH + gapH;
  const screenH = H - screenY;

  return {
    width: W,
    height: H,
    facecam: { y: 0, height: facecamH },
    screen: { y: screenY, height: screenH },
    captionsY: facecamH + Math.round(gapH / 2),
  };
}

/**
 * Baut den ffmpeg-Filter für ein Split-Layout:
 *  [0:v] = Quelle, Facecam-Ausschnitt oben, Spiel-Ausschnitt unten.
 *
 * @param {{facecam_src:{x,y,w,h}, screen_src:{x,y,w,h}}} boxes
 * @param {object} [cfg]
 * @returns {string} filter_complex-Teil (endet mit [v])
 */
export function splitFilter(boxes, cfg = {}) {
  const r = splitRegions(cfg);
  const f = boxes.facecam_src;
  const s = boxes.screen_src;
  return (
    `[0:v]split=2[src_a][src_b];` +
    `[src_a]crop=${f.w}:${f.h}:${f.x}:${f.y},scale=${r.width}:${r.facecam.height}:flags=lanczos[top];` +
    `[src_b]crop=${s.w}:${s.h}:${s.x}:${s.y},scale=${r.width}:${r.screen.height}:flags=lanczos[bot];` +
    `[top][bot]vstack=inputs=2[v]`
  );
}

/**
 * Prüft, ob ein erkanntes Facecam-Rechteck plausibel ist.
 * Typisch:horizontal 16:9 oder 4:3, in einer Bildecke.
 */
export function isPlausibleFacecam(box, frameW, frameH) {
  if (!box || box.w <= 0 || box.h <= 0) return false;
  const ratio = box.w / box.h;
  const saneRatio = ratio > 0.8 && ratio < 2.2;
  const notFullFrame = box.w * box.h < frameW * frameH * 0.45;
  const inCorner =
    (box.x < frameW * 0.35 || box.x + box.w > frameW * 0.65) &&
    (box.y < frameH * 0.35 || box.y + box.h > frameH * 0.65);
  return saneRatio && notFullFrame && inCorner;
}
