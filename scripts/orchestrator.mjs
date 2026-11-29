#!/usr/bin/env node
// ===========================================================================
// Orchestrator (Phase 9): Führt die tägliche Pipeline in der richtigen Reihenfolge aus.
// Läuft in GitHub Actions (nicht lokal, nicht in Cloudflare Workers).
//
// Reihenfolge:
//  1. Streamer-Status prüfen (Twitch Helix) → Worker /api/... (interner Cron)
//  2. Chat sammeln (IRC) → /api/chat
//  3. Hype-Erkennung → /api/hype-detect
//  4. Clip-Planung für neue Events → /api/plan-clip
//  5. Render (FFmpeg) → scripts/render_final.mjs
//  6. Transkription (Whisper) → scripts/transcribe_clip.mjs
//  7. Untertitel bauen → /api/subtitles/build
//  8. QC → /api/qc
//  9. Publish-Queue → /api/publish/process (Modus A: Draft, Modus B: Auto)
//  10. Performance-Metriken sammeln (Zernio) → /api/performance/store
//
// Kostenkontrolle: Bei Kontingent-Überschreitung pausiert der Job mit
// klarer Meldung im Dashboard (resource_usage-Tabelle).
// ===========================================================================

import fs from 'node:fs';

const API_BASE = process.env.API_BASE || 'http://localhost:8787';
const DRY_RUN = process.env.DRY_RUN === '1';
const LOG_LEVEL = process.env.LOG_LEVEL || 'info';

fs.mkdirSync('./logs', { recursive: true });

function log(...args) {
  if (LOG_LEVEL !== 'silent') {
    console.log(`[${new Date().toISOString()}]`, ...args);
  }
  fs.appendFileSync('./logs/orchestrator.log', `[${new Date().toISOString()}] ${args.join(' ')}\n`);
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

export async function run() {
  log('═══ GTA Clipping Pipeline gestartet ═══');
  log(`Modus: ${DRY_RUN ? 'DRY-RUN (keine echte Veröffentlichung)' : 'LIVE'}`);

  const steps = [
    { name: '1. Streamer-Status prüfen', fn: () => fetchJson(`${API_BASE}/api/cron`, { method: 'POST' }) },
    { name: '2. Chat sammeln', fn: () => fetchJson(`${API_BASE}/api/chat/collect`, { method: 'POST' }) },
    { name: '3. Hype-Erkennung', fn: () => fetchJson(`${API_BASE}/api/hype-detect`, { method: 'GET' }) },
    { name: '4. Clip-Planung', fn: () => fetchJson(`${API_BASE}/api/plan-clips`, { method: 'POST' }) },
    { name: '5. QC aller Kandidaten', fn: () => fetchJson(`${API_BASE}/api/qc/run-all`, { method: 'POST' }) },
    { name: '6. Publish-Queue', fn: () => fetchJson(`${API_BASE}/api/publish/process`, { method: 'POST', body: JSON.stringify({ dryRun: DRY_RUN }) }) },
  ];

  let overallOk = true;
  for (const { name, fn } of steps) {
    log(`▶ ${name}`);
    try {
      const res = await fn();
      log(`   ✓ ${JSON.stringify(res).slice(0, 200)}`);
    } catch (e) {
      log(`   ✗ FEHLER: ${e.message}`);
      overallOk = false;
      // Nicht abbrechen: nächste Schritte können trotzdem laufen
    }
  }

  log(overallOk ? '═══ Pipeline erfolgreich abgeschlossen ═══' : '═══ Pipeline mit Fehlern abgeschlossen ═══');
  process.exit(overallOk ? 0 : 1);
}

run().catch((e) => {
  log(`═══ PIPELINE ABGESTURZT: ${e.message} ═══`);
  process.exit(1);
});
