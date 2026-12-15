#!/usr/bin/env node
// Laedt eine lokal editierte MP4 per Zernio-Presign hoch und setzt den
// storage_key des Clips auf die neue publicUrl (Status bleibt unveraendert).
//
// Env: CLIP_ID=<id>  FILE=<pfad.mp4>  API_BASE=<worker-url>

import fs from 'node:fs';
import path from 'node:path';

const API_BASE = process.env.API_BASE || 'https://gta-clipping-platform.gta-clipping-worker.workers.dev';
const CLIP_ID = process.env.CLIP_ID;
const FILE = process.env.FILE;

if (!CLIP_ID || !FILE) {
  console.error('FEHLER: CLIP_ID und FILE erforderlich');
  process.exit(1);
}

const filename = path.basename(FILE);
const presignRes = await fetch(`${API_BASE}/api/zernio/presign`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ filename, contentType: 'video/mp4' }),
});
if (!presignRes.ok) throw new Error(`Presign ${presignRes.status}: ${await presignRes.text()}`);
const { uploadUrl, publicUrl } = await presignRes.json();
console.log('publicUrl:', publicUrl);

const putRes = await fetch(uploadUrl, {
  method: 'PUT',
  headers: { 'Content-Type': 'video/mp4' },
  body: fs.readFileSync(FILE),
});
console.log('PUT status:', putRes.status);
if (!putRes.ok) throw new Error(`Upload fehlgeschlagen: ${putRes.status}`);

const patchBody = { storage_key: publicUrl };
if (process.env.STATUS) patchBody.status = process.env.STATUS;
const patchRes = await fetch(`${API_BASE}/api/clips/${CLIP_ID}`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(patchBody),
});
console.log('PATCH status:', patchRes.status);
if (!patchRes.ok) throw new Error(`Clip-Update fehlgeschlagen: ${patchRes.status}`);

console.log(`OK Clip ${CLIP_ID} storage_key -> ${publicUrl}`);
