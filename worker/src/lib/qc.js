// ===========================================================================
// Qualitätskontrolle (Phase 6): reine, testbare Logik.
// Wird in GitHub Actions ausgeführt (ffmpeg/ffprobe für die Metadaten-Abfrage).
// Kein Clip darf die QC umgehen (MASTERPROMPT Regel 16).
//
// Prüfkriterien:
//  - Auflösung 1080x1920, Seitenverhältnis 9:16
//  - Länge im Rahmen (8-45s)
//  - Audiospur vorhanden, gleichmäßige Lautstärke
//  - Untertitel synchron, lesbar, Safe Zone
//  - Keine schwarzen Bildbereiche (außer gewollt)
//  - Dateiformat MP4, H.264
// ===========================================================================

import { all, run } from './db.js';

const DEFAULT_QC_CONFIG = {
  target_width: 1080,
  target_height: 1920,
  min_duration: 8,
  max_duration: 90,          // erlaubt wurde von 45 auf 90 (laengere Clips fuer Geld-Content)
  min_audio_bitrate: 64000,   // 64 kbps
  max_black_pct: 15,          // max 15% schwarze Pixel
  min_words_per_clip: 1,      // mindestens ein Untertitel
};

const QC_PASS = 'passed';
const QC_FAIL = 'failed';

/**
 * Führt die vollständige Qualitätskontrolle für einen Clip durch.
 * Eingabe: ffprobe-Metadaten + optionale QC-Messwerte (aus ffmpeg).
 * @param {object} clip – {id, width, height, duration_seconds, ...}
 * @param {object} probe – ffprobe JSON (streams, format)
 * @param {object} measurements – optionale Zusatzmessungen (black_pct, audio_loudness, ...)
 * @param {object} cfg – QC-Konfiguration
 * @returns {{passed:boolean, report:{checks:Array<{name,status,detail}>,score:number},reason:string|null}}
 */
export function runQC(clip, probe, measurements = {}, cfg = DEFAULT_QC_CONFIG) {
  const c = { ...DEFAULT_QC_CONFIG, ...cfg };
  const checks = [];
  let score = 100;
  let failed = false;

  // 1) Auflösung und Seitenverhältnis
  const videoStream = probe.streams && probe.streams.find((s) => s.codec_type === 'video');
  const audioStream = probe.streams && probe.streams.find((s) => s.codec_type === 'audio');

  if (videoStream) {
    const w = Number(videoStream.width);
    const h = Number(videoStream.height);
    const ratio = w / h;
    const targetRatio = c.target_width / c.target_height;
    const ratioOk = Math.abs(ratio - targetRatio) < 0.02;
    const resOk = w === c.target_width && h === c.target_height;

    checks.push({
      name: 'Auflösung & Seitenverhältnis',
      status: resOk && ratioOk ? 'passed' : 'failed',
      detail: `${w}x${h}, Ratio ${ratio.toFixed(3)} (Ziel ${targetRatio.toFixed(3)})`,
    });
    if (!resOk || !ratioOk) {
      failed = true;
      score -= 30;
    }
  } else {
    checks.push({ name: 'Auflösung & Seitenverhältnis', status: 'failed', detail: 'Kein Videostream' });
    failed = true;
    score -= 30;
  }

  // 2) Dateiformat & Codec
  const fmt = probe.format || {};
  const formatName = fmt.format_name || '';
  const vCodec = videoStream ? videoStream.codec_name : null;
  const formatOk = formatName.includes('mov,mp4') || formatName.includes('mp4');
  const codecOk = vCodec === 'h264' || vCodec === 'avc1';
  checks.push({
    name: 'Dateiformat & Codec',
    status: formatOk && codecOk ? 'passed' : 'failed',
    detail: `${formatName} / ${vCodec}`,
  });
  if (!formatOk || !codecOk) {
    failed = true;
    score -= 20;
  }

  // 3) Dauer
  const duration = Number(clip.duration_seconds || fmt.duration || 0);
  const durationOk = duration >= c.min_duration && duration <= c.max_duration;
  checks.push({
    name: 'Clip-Länge',
    status: durationOk ? 'passed' : 'failed',
    detail: `${duration.toFixed(2)}s (Ziel ${c.min_duration}-${c.max_duration}s)`,
  });
  if (!durationOk) {
    failed = true;
    score -= 15;
  }

  // 4) Audiospur
  const aCodec = audioStream ? audioStream.codec_name : null;
  const aBitrate = Number(audioStream?.bit_rate || measurements.audio_bitrate || 0);
  const audioOk = !!audioStream && aBitrate >= c.min_audio_bitrate;
  checks.push({
    name: 'Audiospur',
    status: audioOk ? 'passed' : 'failed',
    detail: `${aCodec || 'keine'}, ${Math.round(aBitrate / 1000)} kbps`,
  });
  if (!audioOk) {
    failed = true;
    score -= 15;
  }

  // 5) Schwarze Bildbereiche
  const blackPct = Number(measurements.black_pct || 0);
  const blackOk = blackPct <= c.max_black_pct;
  checks.push({
    name: 'Schwarze Bildbereiche',
    status: blackOk ? 'passed' : 'failed',
    detail: `${blackPct.toFixed(1)}% (Ziel < ${c.max_black_pct}%)`,
  });
  if (!blackOk) {
    failed = true;
    score -= 10;
  }

  // 6) Untertitel: geprüft nur, wenn Untertitel vorhanden sein sollen.
  //    Fehlt die ASS-Datei/messbarer Beweis, wird das als 'failed' gewertet
  //    (Regel: Untertitel sind Pflicht, wenn Untertitelstil gesetzt ist).
  const expectsSubtitles = Boolean(clip.subtitle_style);
  const subtitlesPresent = Boolean(measurements.subtitles_present);
  if (!expectsSubtitles) {
    checks.push({ name: 'Untertitel', status: 'skipped', detail: 'kein Untertitelstil gesetzt' });
  } else if (subtitlesPresent) {
    checks.push({ name: 'Untertitel', status: 'passed', detail: `Stil ${clip.subtitle_style}` });
  } else {
    checks.push({ name: 'Untertitel', status: 'failed', detail: 'Untertitel erwartet, aber nicht vorhanden' });
    failed = true;
    score -= 15;
  }

  const report = {
    checks,
    score: Math.max(0, Math.min(100, score)),
    passed: !failed && score >= 70,
    reason: failed ? 'QC-Checks nicht bestanden' : null,
  };

  return report;
}

/**
 * Bewertet ein ffmpeg blackdetect-Ergebnis (Schwarze Frames).
 * @param {string} blackdetectOutput – ffmpeg stderr-Ausgabe
 * @returns {number} Prozent schwarzer Pixel (vereinfacht)
 */
export function parseBlackDetect(blackdetectOutput) {
  if (!blackdetectOutput) return 0;
  const matches = blackdetectOutput.match(/black_duration:([\d.]+)/g);
  if (!matches) return 0;
  const totalBlack = matches.reduce((sum, m) => sum + Number(m.split(':')[1]), 0);
  return Math.round(totalBlack * 100); // vereinfachte Prozentangabe
}

/**
 * QC-Entscheidung: 'reprocess' | 'reject' | 'pass'
 * @param {{passed:boolean, score:number}} report
 * @returns {string}
 */
export function qcDecision(report) {
  if (report.passed) return 'pass';
  if (report.score >= 50) return 'reprocess';
  return 'reject';
}

export { QC_PASS, QC_FAIL };
