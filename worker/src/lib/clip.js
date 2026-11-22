// ===========================================================================
// Clip-Logik (rein, testbar): Zeitfenster um einen Höhepunkt bestimmen.
// Keine I/O, keine FFmpeg-Aufrufe – nur Mathematik, damit es testbar bleibt.
// ===========================================================================

/**
 * Bestimmt Clip-Start/-Ende um einen Peak-Zeitpunkt.
 *
 * Regeln (aus config/defaults.json → clip):
 *  - Einige Sekunden Vor-/Nachlauf, damit Aussagen nicht abgeschnitten werden
 *  - Mindest- und Höchstlänge
 *  - Nie über die Quelldauer hinaus
 *  - Bei sehr kurzer Quelle: so viel Kontext wie möglich
 *
 * @param {object} p
 * @param {number} p.peakSeconds   Höhepunkt relativ zum Quellvideo (s)
 * @param {number} p.sourceDuration Gesamtlänge der Quelle (s)
 * @param {number} [p.preRoll=5]   Sekunden vor dem Peak
 * @param {number} [p.postRoll=5]  Sekunden nach dem Peak
 * @param {number} [p.minSeconds=8]
 * @param {number} [p.maxSeconds=45]
 * @returns {{start:number, end:number, duration:number, clampedStart:boolean, clampedEnd:boolean}}
 */
export function planClipWindow({
  peakSeconds,
  sourceDuration,
  preRoll = 5,
  postRoll = 5,
  minSeconds = 8,
  maxSeconds = 45,
}) {
  const dur = Number(sourceDuration);
  const peak = Number(peakSeconds);
  if (!Number.isFinite(dur) || dur <= 0) throw new Error('sourceDuration must be > 0');
  if (!Number.isFinite(peak) || peak < 0) throw new Error('peakSeconds must be >= 0');

  let start = peak - preRoll;
  let end = peak + postRoll;

  // Untere/obere Grenze an der Quelle
  let clampedStart = false;
  let clampedEnd = false;
  if (start < 0) { start = 0; clampedStart = true; }
  if (end > dur) { end = dur; clampedEnd = true; }

  // Mindestlänge: hinten auffüllen, sonst vorne
  if (end - start < minSeconds) {
    const need = minSeconds - (end - start);
    end = Math.min(dur, end + need);
    if (end - start < minSeconds) start = Math.max(0, end - minSeconds);
  }

  // Höchstlänge: symmetrisch um den Peak beschneiden (Peak bleibt enthalten)
  if (end - start > maxSeconds) {
    const half = maxSeconds / 2;
    start = Math.max(0, peak - half);
    end = Math.min(dur, start + maxSeconds);
    if (end - start > maxSeconds) start = Math.max(0, end - maxSeconds);
  }

  // Rundung auf 0.01 s, damit FFmpeg keine Float-Artefakte schneidet
  start = Math.round(start * 100) / 100;
  end = Math.round(end * 100) / 100;

  return {
    start,
    end,
    duration: Math.round((end - start) * 100) / 100,
    clampedStart,
    clampedEnd,
  };
}

/**
 * Rechnet einen absoluten Zeitstempel (ISO) in Sekunden relativ zum
 * Session-Start um. Wird für Chat↔Video-Synchronisation benötigt.
 * @param {string} isoTime
 * @param {string} sessionStartIso
 * @returns {number} Sekunden (kann negativ sein, wenn Zeit vor Start)
 */
export function relativeSeconds(isoTime, sessionStartIso) {
  const t = Date.parse(isoTime);
  const s = Date.parse(sessionStartIso);
  if (!Number.isFinite(t) || !Number.isFinite(s)) return NaN;
  return Math.round((t - s) / 100) / 10;
}

/**
 * Prüft, ob eine Quelle autorisiert ist (Typ + Rechte).
 * Bewusst streng: unbekannte Typen sind NICHT erlaubt.
 */
const SAFE_SOURCE_KINDS = new Set(['streamer_file', 'authorized_feed', 'published_vod']);

export function isSourceKindAllowed(kind) {
  return SAFE_SOURCE_KINDS.has(String(kind || '').toLowerCase());
}

/**
 * Erzeugt einen stabilen Idempotenz-Key für einen Clip-Job.
 */
export function clipJobKey({ streamerId, eventId }) {
  return `clip:${streamerId}:${eventId}`;
}
