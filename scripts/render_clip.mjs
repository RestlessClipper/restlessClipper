#!/usr/bin/env node
// ===========================================================================
// FFmpeg-Clip-Render (Phase 4.5): schneidet einen geplanten Clip aus der Quelle.
// Läuft in GitHub Actions (ffmpeg, kein Cloudflare Worker).
//
// Ablauf:
//  1. Holt Clip-Kandidaten von der Worker-API (/api/clips?status=candidate)
//  2. Lädt Quellvideo herunter (direkte URL)
//  3. Schneidet mit ffmpeg: 1080x1920 (9:16), H.264, AAC
//  4. Lädt Render zu Zernio hoch (Presigned URL über /api/zernio/presign)
//  5. Setzt Clip-Status auf 'ready'
// ===========================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const API_BASE = process.env.API_BASE || 'http://localhost:8787';
const ZERNIO_API_KEY = process.env.ZERNIO_API_KEY;
const WORK_DIR = process.env.WORK_DIR || '/tmp/gta-render';

fs.mkdirSync(WORK_DIR, { recursive: true });

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...opts.headers },
    ...opts,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${url} → ${res.status} ${text}`);
  }
  return res.json();
}

/** Quellvideo herunterladen (yt-dlp für Twitch-Clips, fetch für direkte MP4s) */
async function downloadSource(location) {
  const local = path.join(WORK_DIR, `source_${Date.now()}.mp4`);

  if (location.includes('twitch.tv')) {
    // Twitch-Clip: yt-dlp erkennt die Clip-Seite und liefert einen echten MP4-Container
    execFileSync('yt-dlp', [
      '-f', 'best[ext=mp4]/best',
      '--merge-output-format', 'mp4',
      '--no-playlist',
      '--no-part',
      '--retries', '3',
      '--output', local,
      location,
    ], { stdio: 'pipe', maxBuffer: 200 * 1024 * 1024 });

    if (!fs.existsSync(local)) throw new Error(`yt-dlp hat keine Datei erzeugt: ${local}`);
    const stat = fs.statSync(local);
    if (stat.size < 10_000) throw new Error(`Download zu klein (${stat.size} Bytes) – vermutlich HTML-Fehler`);

    // MP4-Signatur prüfen: Bytes 4-8 müssen "ftyp" sein
    const head = fs.readFileSync(local).subarray(0, 12);
    if (head.length < 12 || head.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error(`Heruntergeladene Datei ist kein MP4 (Header: ${head.toString('ascii', 0, 12)})`);
    }
    return local;
  }

  const res = await fetch(location);
  if (!res.ok) throw new Error(`source download ${location} → ${res.status}`);
  const buf = await res.arrayBuffer();
  fs.writeFileSync(local, Buffer.from(buf));
  return local;
}

/** Führt ffmpeg-Schnitt aus (9:16, H.264, AAC) */
async function renderClip(sourcePath, startSec, endSec, outPath, layout) {
  const dur = endSec - startSec;
  // 'increase' + crop ergibt "cover"-Verhalten: Bild füllt 9:16, Überstand wird abgeschnitten.
  // Hinweis: 'cover' ist KEIN gültiger ffmpeg-Wert (nur disable|decrease|increase).
  let vf;
  if (layout === 'facecam') {
    vf = `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30`;
  } else {
    vf = `scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30`;
  }

  const args = [
    '-y',
    '-ss', String(startSec),
    '-i', sourcePath,
    '-t', String(dur),
    '-vf', vf,
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '23',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    '-shortest',
    outPath,
  ];

  execFileSync('ffmpeg', args, { stdio: 'pipe', maxBuffer: 100 * 1024 * 1024 });
  return outPath;
}

/** Zernio: Presigned URL abrufen + Datei hochladen, gibt publicUrl zurück */
async function uploadToZernio(filePath) {
  const filename = path.basename(filePath);

  // 1. Presigned URL vom Worker (der hat das Zernio-Secret)
  const presignRes = await fetch(`${API_BASE}/api/zernio/presign`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${ZERNIO_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ filename, contentType: 'video/mp4' }),
  });
  if (!presignRes.ok) {
    const text = await presignRes.text();
    throw new Error(`Zernio presign failed: ${presignRes.status} ${text}`);
  }
  const { uploadUrl, publicUrl } = await presignRes.json();

  // 2. Video hochladen
  const fileBuf = fs.readFileSync(filePath);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4' },
    body: fileBuf,
  });
  if (!putRes.ok) {
    const text = await putRes.text();
    throw new Error(`Zernio upload failed: ${putRes.status} ${text}`);
  }

  return publicUrl;
}

/** Clip-Status in der Worker-API aktualisieren */
async function updateClipStatus(clipId, status, storageKey = null) {
  const body = { status };
  if (storageKey) body.storage_key = storageKey;

  const res = await fetch(`${API_BASE}/api/clips/${clipId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Clip status update failed: ${res.status}`);
  return res.json();
}

export async function run() {
  // 1) Kandidaten holen (optional nur ein bestimmter Clip via CLIP_ID)
  const onlyId = process.env.CLIP_ID ? Number(process.env.CLIP_ID) : null;
  let clips;
  if (onlyId) {
    const { clip } = await fetchJson(`${API_BASE}/api/clips/${onlyId}`);
    if (!clip) throw new Error(`Clip ${onlyId} nicht gefunden`);
    if (clip.status !== 'candidate') {
      log(`Clip ${onlyId} hat Status ${clip.status}, kein Render`);
      return;
    }
    clips = [clip];
  } else {
    ({ clips } = await fetchJson(`${API_BASE}/api/clips?status=candidate&limit=5`));
  }
  if (!clips.length) {
    log('Keine Clips zum Rendern');
    return;
  }

  for (const clip of clips) {
    // Split-Clips gehoeren der taeglichen Edit-Pipeline (scripts/daily_edit.py)
    if (clip.layout === 'split' && process.env.EDITED_SPLIT !== '1') {
      log(`Clip ${clip.id} ist Split -> uebersprungen (Edit-Pipeline)`);
      continue;
    }
    log(`Rendere Clip ${clip.id} (${clip.duration_seconds}s)`);
    try {
      // Quellvideo laden: bevorzugt die clip-eigene source_url (Twitch-Clip),
      // sonst erste autorisierte Quelle des Streamers
      const { sources } = await fetchJson(`${API_BASE}/api/sources?streamer_id=${encodeURIComponent(clip.streamer_id)}`);
      const fallbackSource = sources[0] || null;
      if (!clip.source_url && !fallbackSource) throw new Error('Keine autorisierte Quelle');

      const sourceLocation = clip.source_url || fallbackSource.location;
      const sourceDuration = clip.source_url
        ? (clip.duration_seconds || 60)
        : (fallbackSource.duration_seconds || 60);
      const sourcePath = await downloadSource(sourceLocation);

      // Rendern (layout aus Clip-DB übergeben)
      const outPath = path.join(WORK_DIR, `clip_${clip.id}.mp4`);
      const startSec = Math.max(0, sourceDuration / 2 - clip.duration_seconds / 2);
      const endSec = startSec + clip.duration_seconds;

      await renderClip(sourcePath, startSec, endSec, outPath, clip.layout || 'split');

      // Zu Zernio hochladen
      const mediaUrl = await uploadToZernio(outPath);

      // Clip-Status aktualisieren
      await updateClipStatus(clip.id, 'ready', mediaUrl);

      log(`Clip ${clip.id} bereit: ${mediaUrl}`);

      // Aufräumen
      fs.unlinkSync(sourcePath);
      fs.unlinkSync(outPath);
    } catch (e) {
      log(`Clip ${clip.id} FEHLGESCHLAGEN: ${e.message}`);
      try {
        await updateClipStatus(clip.id, 'qc_failed');
      } catch (_) { /* ignorieren */ }
    }
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
