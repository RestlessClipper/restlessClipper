#!/usr/bin/env node
// ===========================================================================
// Finaler 9:16-Render (Phase 5 Teil 2): schneidet, re-frammt, fügt Untertitel
// und Musik hinzu. Läuft in GitHub Actions (ffmpeg, kein Cloudflare Worker).
//
// Input: Quellvideo + Crop-Track (aus computeCropTrack) + Untertitel-Karten
// (aus buildSubtitleCards) + optionale Musik
// Output: 1080x1920 MP4, H.264, AAC, TikTok-kompatibel
// ===========================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SOURCE = process.env.SOURCE_VIDEO; // Pfad zum Quellvideo
const OUT = process.env.OUT_VIDEO || './out/final.mp4';
const CROP_TRACK = process.env.CROP_TRACK; // JSON-Datei aus computeCropTrack
const SUBTITLES = process.env.SUBTITLES; // ASS-Datei aus generateAssSubtitles
const MUSIC = process.env.MUSIC; // optionale Hintergrundmusik
const MUSIC_VOLUME = Number(process.env.MUSIC_VOLUME || 0.15); // leise unter Stimme

const START = Number(process.env.START || 0); // Clip-Start (Sekunden)
const DURATION = Number(process.env.DURATION || 22); // Clip-Länge

fs.mkdirSync(path.dirname(OUT), { recursive: true });

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

/**
 * Baut den ffmpeg-Filter-Komplex für Reframing + Untertitel + Musik.
 * Nutzt crop+scale für 9:16, ass Untertitel overlay, audio mix.
 */
function buildFilterComplex(cropTrackJson, hasSubtitles, hasMusic) {
  const parts = [];

  // 1) Videospur: crop + scale (9:16)
  if (cropTrackJson) {
    const track = JSON.parse(fs.readFileSync(cropTrackJson, 'utf8'));
    // Wir nehmen den mittleren Crop-Wert des Tracks (vereinfacht, kein Keyframe-Animation)
    const middle = track[Math.floor(track.length / 2)];
    const c = middle.crop || middle;
    if (c) {
      parts.push(`[0:v]crop=${c.width}:${c.height}:${c.x}:${c.y},scale=1080:1920:flags=lanczos[v]`);
    } else {
      parts.push(`[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[v]`);
    }
  } else {
    parts.push(`[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[v]`);
  }

  // 2) Untertitel overlay (ASS)
  if (hasSubtitles) {
    parts.push(`[v]ass=${SUBTITLES}[vsub]`);
  } else {
    parts.push(`[v][0:v]overlay[vsub]`); // Fallback
  }

  // 3) Audio: Quelle + optionale Musik (leise unter Stimme)
  let audioFilter = '[0:a]';
  if (hasMusic) {
    audioFilter = `[0:a]volume=1.0[a_main];[1:a]volume=${MUSIC_VOLUME}[a_music];[a_main][a_music]amix=inputs=2:duration=shortest[a_final]`;
  } else {
    audioFilter = `[0:a]volume=1.0[a_final]`;
  }

  return { vf: parts.join(','), af: audioFilter, mapVideo: hasSubtitles ? '[vsub]' : '[v]', mapAudio: '[a_final]' };
}

export async function run() {
  if (!SOURCE) {
    console.error('FEHLER: SOURCE_VIDEO nicht gesetzt');
    process.exit(1);
  }

  const hasSubtitles = Boolean(SUBTITLES && fs.existsSync(SUBTITLES));
  const hasMusic = Boolean(MUSIC && fs.existsSync(MUSIC));
  const { vf, af, mapVideo, mapAudio } = buildFilterComplex(CROP_TRACK, hasSubtitles, hasMusic);

  const args = [
    '-y',
    '-ss', String(START),
    '-t', String(DURATION),
  ];

  // Inputs
  args.push('-i', SOURCE);
  if (hasMusic) args.push('-i', MUSIC);

  args.push('-filter_complex', vf);
  args.push('-map', mapVideo);
  args.push('-map', mapAudio);
  args.push('-c:v', 'libx264');
  args.push('-preset', 'fast');
  args.push('-crf', '23');
  args.push('-c:a', 'aac');
  args.push('-b:a', '128k');
  args.push('-movflags', '+faststart');
  args.push('-pix_fmt', 'yuv420p');
  args.push(OUT);

  try {
    log(`Rendere ${SOURCE} → ${OUT} (${DURATION}s ab ${START}s)`);
    execFileSync('ffmpeg', args, { stdio: 'pipe', maxBuffer: 100 * 1024 * 1024 });

    // ffprobe-Validierung
    const info = execFileSync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:a', '-show_entries', 'stream=codec_name,width,height,sample_rate,channels',
       '-of', 'csv=p=0', OUT],
      { encoding: 'utf8' }
    );
    log(`Fertig: ${info.trim().replace(/\n/g, ' | ')}`);
  } catch (e) {
    console.error(`RENDER FEHLGESCHLAGEN: ${e.message}`);
    process.exit(1);
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
