#!/usr/bin/env node
// ===========================================================================
// Whisper-Transkription (Phase 5): deutsche Wort-genaue Transkription.
// Läuft in GitHub Actions (lokal, keine API-Kosten, kein OpenRouter nötig).
// Nutzt installiertes `whisper` (openai-whisper Python-Paket).
// ===========================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const CLIPS_DIR = process.env.CLIPS_DIR || './clips';
const OUT_DIR = process.env.OUT_DIR || './transcripts';
const MODEL = process.env.WHISPER_MODEL || 'base'; // tiny|base|small|medium|large-v3

fs.mkdirSync(OUT_DIR, { recursive: true });

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

function findMp4Files(dir) {
  const result = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.isDirectory()) result.push(...findMp4Files(path.join(dir, e.name)));
    else if (e.name.endsWith('.mp4')) result.push(path.join(dir, e.name));
  }
  return result;
}

export async function run() {
  const files = findMp4Files(CLIPS_DIR);
  if (!files.length) {
    log(`Keine MP4-Dateien in ${CLIPS_DIR}`);
    return;
  }

  log(`Transkribiere ${files.length} Datei(en) mit Whisper-Modell '${MODEL}' (deutsch)`);

  for (const file of files) {
    const base = path.basename(file, '.mp4');
    const outJson = path.join(OUT_DIR, `${base}.json`);
    const outTxt = path.join(OUT_DIR, `${base}.txt`);

    // Bereits transkribiert überspringen
    if (fs.existsSync(outJson)) {
      log(`Überspringe ${base} (bereits vorhanden)`);
      continue;
    }

    try {
      log(`Transkribiere ${file} ...`);
      execFileSync(
        'python',
        ['-m', 'whisper', file,
          '--model', MODEL,
          '--language', 'de',
          '--output_dir', OUT_DIR,
          '--output_format', 'json,txt',
          '--verbose', 'false'],
        { stdio: 'pipe', maxBuffer: 50 * 1024 * 1024 }
      );
      log(`Fertig: ${base}`);
    } catch (e) {
      log(`FEHLER bei ${file}: ${e.message}`);
    }
  }

  log('Transkription abgeschlossen');
}

run().catch((e) => { console.error(e); process.exit(1); });
