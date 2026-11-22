// ===========================================================================
// Videoanalyse (Phase 4): reine Logik, testbar, ohne FFmpeg-I/O im Test.
// Die tatsächliche Frame-Extraktion läuft in GitHub Actions via ffmpeg
// (scenedetect, OpenCV Haar/MediaPipe) – hier nur die Auswertung.
// ===========================================================================

import { all, run } from './db.js';

const DEFAULT_VIDEO_CONFIG = {
  sceneChangeThreshold: 0.3,   // 0–1, Anteil geänderter Pixel für Szenenwechsel
  motionThreshold: 0.15,       // 0–1, Bewegung pro Frame
  faceConfidence: 0.7,         // 0–1
  minEventSeconds: 2,
};

/**
 * Baut ein Videoprofil aus ffmpeg/OpenCV-Messwerten (Stub für CI-Jobs).
 * Eingabe: Frames mit
 *   - ts: Zeitstempel
 *   - sceneChange: 0–1 (Pixeländerung zum vorherigen Frame)
 *   - motion: 0–1 (Bewegungsanteil)
 *   - faces: Anzahl erkannte Gesichter
 *   - faceConfidence: 0–1
 *   - gtaHud: bool, GTA-HUD erkannt (Spielgeschehen)
 *
 * Ausgabe: Ereignisse mit Typ 'scene_change' | 'motion' | 'face' | 'gta_event'
 */
export function analyzeVideoFrames(frames, cfg = DEFAULT_VIDEO_CONFIG) {
  const s = { ...DEFAULT_VIDEO_CONFIG, ...cfg };
  const events = [];
  if (!frames.length) return events;

  for (const f of frames) {
    if (f.sceneChange >= s.sceneChangeThreshold) {
      events.push({ ts: f.ts, type: 'scene_change', confidence: clamp(0, 1, f.sceneChange), details: { sceneChange: f.sceneChange } });
    }
    if (f.motion >= s.motionThreshold && f.motion < 1) {
      events.push({ ts: f.ts, type: 'motion', confidence: clamp(0, 1, f.motion), details: { motion: f.motion } });
    }
    if (f.faces > 0 && f.faceConfidence >= s.faceConfidence) {
      events.push({ ts: f.ts, type: 'face', confidence: f.faceConfidence, details: { faces: f.faces } });
    }
    if (f.gtaHud) {
      events.push({ ts: f.ts, type: 'gta_event', confidence: 0.8, details: { hud: true } });
    }
  }
  return events;
}

function clamp(min, max, v) {
  return Math.max(min, Math.min(max, v));
}

// ---------------------------------------------------------------------------
// DB: Video-Ereignisse speichern (Stub, wird vom CI-Job aufgerufen)
// ---------------------------------------------------------------------------
export async function storeVideoEvents(env, sessionId, events) {
  let stored = 0;
  for (const e of events) {
    try {
      await run(env,
        `INSERT INTO detected_events (session_id, streamer_id, event_type, start_ts, end_ts, peak_ts, description, source)
         VALUES (?, NULL, ?, ?, ?, NULL, ?, 'video')`,
        [sessionId, e.type, e.ts, e.ts, JSON.stringify(e.details ?? {})]
      );
      stored++;
    } catch {
      // überspringen
    }
  }
  return stored;
}

export function videoEventScore(events) {
  if (!events.length) return 0;
  const types = new Set(events.map((e) => e.type));
  return Math.min(100, types.size * 20 + events.length * 4);
}
