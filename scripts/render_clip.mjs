#!/usr/bin/env node
// ===========================================================================
// FFmpeg-Clip-Render (Phase 4): schneidet einen geplanten Clip aus der Quelle.
// Läuft in GitHub Actions (nicht lokal, nicht in Cloudflare Workers wegen 10ms
// CPU-Limit).
//
// Ablauf:
//  1. Holt Clip-Kandidaten von /api/clips?status=candidate
//  2. Lädt Quellvideo (R2 oder direkte URL)
//  3. Schneidet mit ffmpeg: Start/Ende, 1080x1920 (9:16), H.264, AAC
//  4. Lädt Render hoch zu R2 (oder direkt zu Zernio-Presign)
//  5. Setzt Clip-Status auf 'ready' (oder 'qc_failed' bei Fehler)
// ===========================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const API_BASE = process.env.API_BASE || 'http://localhost:8787';
const WORK_DIR = process.env.WORK_DIR || '/tmp/gta-render';
const R2_BUCKET = process.env.R2_BUCKET || 'gta-clipping-media';
const R2_ENDPOINT = process.env.R2_ENDPOINT; // z.B. https://<account>.r2.cloudflarestorage.com

fs.mkdirSync(WORK_DIR, { recursive: true });

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json', ...opts.headers }, ...opts });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json();
}

/** Quellvideo herunterladen (R2-Key oder direkte URL) */
async function downloadSource(location) {
  const local = path.join(WORK_DIR, `source_${Date.now()}.mp4`);
  if (R2_ENDPOINT && location.startsWith('r2://')) {
    const key = location.slice(5);
    // r2cli oder aws cli wären hier sauberer; einfacher: presigned URL vom Worker holen
    const { url } = await fetchJson(`${API_BASE}/api/sources/presign?key=${encodeURIComponent(key)}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`R2 download ${key} → ${res.status}`);
    const buf = await res.arrayBuffer();
    fs.writeFileSync(local, Buffer.from(buf));
  } else {
    const res = await fetch(location);
    if (!res.ok) throw new Error(`source download ${location} → ${res.status}`);
    const buf = await res.arrayBuffer();
    fs.writeFileSync(local, Buffer.from(buf));
  }
  return local;
}

/** Führt ffmpeg-Schnitt aus und gibt Pfad zum Render zurück */
async function renderClip(sourcePath, startSec, endSec, outPath) {
  const dur = endSec - startSec;
  const vf = `scale=1080:1920:force_original_aspect_ratio=cover,crop=1080:1920,fps=30`;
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
  execFileSync('ffmpeg', args, { stdio: 'pipe' });
  return outPath;
}

export async function run() {
  // 1) Kandidaten holen
  const { clips } = await fetchJson(`${API_BASE}/api/clips?status=candidate&limit=5`);
  if (!clips.length) {
    log('Keine Clips zum Rendern');
    return;
  }

  for (const clip of clips) {
    log(`Rendere Clip ${clip.id} (${clip.duration_seconds}s)`);
    try {
      // Quellvideo laden (vereinfacht: Location aus Source-Tabelle holen)
      const { sources } = await fetchJson(`${API_BASE}/api/sources?streamer_id=${encodeURIComponent(clip.streamer_id)}`);
      if (!sources.length) throw new Error('Keine autorisierte Quelle');
      const src = sources[0];

      const sourcePath = await downloadSource(src.location);
      const outPath = path.join(WORK_DIR, `clip_${clip.id}.mp4`);

      // FIXME: start/end aus Clip-Details holen (aktuell placeholder: Mitte der Quelle)
      const startSec = Math.max(0, (src.duration_seconds || 60) / 2 - clip.duration_seconds / 2);
      const endSec = startSec + clip.duration_seconds;

      await renderClip(sourcePath, startSec, endSec, outPath);

      // 3) Zu R2 hochladen (vereinfacht: Presign vom Worker)
      const putRes = await fetchJson(`${API_BASE}/api/sources/put?key=clips/clip_${clip.id}.mp4`, {
        method: 'PUT',
        headers: { 'Content-Type': 'video/mp4' },
        body: fs.readFileSync(outPath),
      });

      // 4) Clip-Status aktualisieren
      await fetchJson(`${API_BASE}/api/clips/${clip.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ready', storage_key: `r2://${R2_BUCKET}/clips/clip_${clip.id}.mp4` }),
      });

      log(`Clip ${clip.id} ready`);
      fs.unlinkSync(sourcePath);
      fs.unlinkSync(outPath);
    } catch (e) {
      log(`Clip ${clip.id} FEHLGESCHLAGEN: ${e.message}`);
      await fetchJson(`${API_BASE}/api/clips/${clip.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'qc_failed' }),
      });
    }
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
