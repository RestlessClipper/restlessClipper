// ===========================================================================
// Audioanalyse (Phase 4): reine Logik, testbar, ohne FFmpeg-I/O im Test.
// Die tatsächliche Audio-Extraktion läuft in GitHub Actions via ffmpeg
// (ebur128/volumedetect) – hier nur die Auswertung der Messwerte.
// ===========================================================================

/**
 * Erkennt Audio-Ereignisse aus ffmpeg-Messwerten.
 *
 * Eingabe: Array von Segmenten (z.B. 1-Sekunden-Fenster) mit:
 *   - meanVolume: mittlere Lautstärke (dB)
 *   - maxVolume:  Spitzenlautstärke (dB)
 *   - speechProb: Wahrscheinlichkeit Sprache (0–1, von VAD-Modell)
 *
 * Ausgabe: Ereignisse mit Typ 'loudness_spike' | 'speech' | 'silence_after_event'
 *
 * Regeln (aus config/defaults.json → audio oder defaults):
 *  - Lautstärke-Spike: maxVolume deutlich über dem Median des Streams
 *  - Sprechphase: speechProb >= 0.6 über mehrere Fenster
 *  - Stille nach Ereignis: plötzlicher Abfall nach lautem Abschnitt
 * ===========================================================================

import { all, run, get } from './db.js';

/**
 * Baut ein Hörprofil aus ffmpeg-Daten (Stub für die CI-Jobs).
 * In der CI läuft ffmpeg ebur128/volumedetect; hier wird nur ausgewertet.
 * @param {Array<{ts:string, meanVolume:number, maxVolume:number, speechProb:number}>} segments
 * @param {object} cfg
 */
export function analyzeAudioSegments(segments, cfg = null) {
  const DEFAULT_AUDIO_CONFIG = {
    loudnessThresholdDb: -20,       // ab wann "laut"
    spikeThresholdDb: 12,           // Differenz zum Median für Spike
    minSpeechProb: 0.6,
    minSpeechWindows: 3,            // aufeinanderfolgende Fenster
    silenceThresholdDb: -45,
  };
  const s = { ...DEFAULT_AUDIO_CONFIG, ...(cfg || {}) };
  const events = [];
  if (!segments.length) return events;

  // Median der mittleren Lautstärke über alle Fenster (Robustheit gegen Ausreißer)
  const vols = segments.map((x) => x.meanVolume).filter((v) => Number.isFinite(v));
  const medianVol = median(vols);

  let speechRun = 0;
  let lastLoudEnd = null;

  for (const seg of segments) {
    const ts = seg.ts;
    const loud = seg.maxVolume > s.loudnessThresholdDb;
    const spike = loud && seg.maxVolume - medianVol >= s.spikeThresholdDb;

    if (spike) {
      events.push({ ts, type: 'loudness_spike', confidence: clamp(0, 1, (seg.maxVolume - medianVol) / 20), details: { maxVolume: seg.maxVolume, medianVol } });
      lastLoudEnd = ts;
    }

    // Sprechphase
    if (seg.speechProb >= s.minSpeechProb) {
      speechRun++;
      if (speechRun >= s.minSpeechWindows) {
        events.push({ ts, type: 'speech_phase', confidence: seg.speechProb, details: { run: speechRun } });
        speechRun = 0; // nicht mehrfach feuern
      }
    } else {
      speechRun = 0;
    }

    // Stille nach lautem Abschnitt (Überraschung/Reaktion)
    if (lastLoudEnd && seg.maxVolume < s.silenceThresholdDb) {
      events.push({ ts, type: 'silence_after_event', confidence: 0.6, details: { since: lastLoudEnd } });
      lastLoudEnd = null; // einmalig
    }
  }

  return events;
}

function median(vals) {
  if (!vals.length) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function clamp(min, max, v) {
  return Math.max(min, Math.min(max, v));
}

// ---------------------------------------------------------------------------
// DB: Audio-Ereignisse speichern (Stub, wird vom CI-Job aufgerufen)
// ---------------------------------------------------------------------------
export async function storeAudioEvents(env, sessionId, events) {
  let stored = 0;
  for (const e of events) {
    try {
      await run(env,
        `INSERT INTO detected_events (session_id, streamer_id, event_type, start_ts, end_ts, peak_ts, description, source)
         VALUES (?, NULL, ?, ?, ?, NULL, ?, 'audio')`,
        [sessionId, e.type, e.ts, e.ts, e.details ?? JSON.stringify(e.details)]
      );
      stored++;
    } catch {
      // überspringen
    }
  }
  return stored;
}

export function audioEventScore(events) {
  if (!events.length) return 0;
  // Mehrere verschiedene Ereignistypen = höherer Score
  const types = new Set(events.map((e) => e.type));
  return Math.min(100, types.size * 25 + events.length * 5);
}
