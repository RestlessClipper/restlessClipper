#!/usr/bin/env node
// ===========================================================================
// Kostenmonitor (Phase 9): Prüft alle Kontingente und setzt Warnungen/Pausen.
// Läuft täglich in GitHub Actions.
// ===========================================================================

import fs from 'node:fs';

const API_BASE = process.env.API_BASE || 'http://localhost:8787';

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
  fs.appendFileSync('./logs/cost_monitor.log', `[${new Date().toISOString()}] ${args.join(' ')}\n`);
}

export async function run() {
  log('═══ Kostenmonitor gestartet ═══');

  const res = await fetch(`${API_BASE}/api/stats`, { headers: { 'Content-Type': 'application/json' } });
  if (!res.ok) throw new Error(`Stats-Endpoint ${res.status}`);
  const stats = await res.json();

  const costs = stats.costs || [];
  let anyPaused = false;
  let anyWarn = false;

  for (const c of costs) {
    const pct = c.pct ?? 0;
    if (pct >= 95) {
      log(`🛑 PAUSE: ${c.service}.${c.metric} bei ${pct}% (${c.used}/${c.limit})`);
      anyPaused = true;
    } else if (pct >= 75) {
      log(`⚠️  WARNUNG: ${c.service}.${c.metric} bei ${pct}% (${c.used}/${c.limit})`);
      anyWarn = true;
    } else {
      log(`✓ OK: ${c.service}.${c.metric} bei ${pct}%`);
    }
  }

  if (anyPaused) {
    log('═══ Mindestens ein Kontingent pausiert – keine neuen Jobs bis zum nächsten Monat ═══');
  } else if (anyWarn) {
    log('═══ Warnungen aktiv, aber Betrieb läuft weiter ═══');
  } else {
    log('═══ Alle Kontingente im grünen Bereich ═══');
  }
}

run().catch((e) => {
  console.error(`Kostenmonitor Fehler: ${e.message}`);
  process.exit(1);
});
