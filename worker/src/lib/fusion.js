// ===========================================================================
// Ereignis-Fusion (Phase 4): Verschiedene Quellen (chat, audio, video) zu
// einem vereinten Hype-Event zusammenführen, wenn sie nah beieinander liegen.
// Reine Logik, testbar, kein I/O.
// ===========================================================================

const FUSION_WINDOW_MS = 10_000; // 10 s: alles was darin passiert, gehört zusammen

export function fuseEvents(events) {
  if (!events || !events.length) return [];

  // Nach Zeitstempel sortieren
  const sorted = [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const fused = [];
  let current = { ...sorted[0] };

  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i];
    const gap = Date.parse(next.ts) - Date.parse(current.peak_ts || current.ts);

    if (gap <= FUSION_WINDOW_MS) {
      // Zusammenführen
      current.types = current.types || [current.type];
      current.types.push(next.type);
      current.types = [...new Set(current.types)];
      current.confidence = Math.max(current.confidence || 0, next.confidence || 0);
      current.sources = current.sources || [current.source];
      current.sources.push(next.source);
      current.sources = [...new Set(current.sources)];
      current.details = current.details || {};
      current.details.fused_from = (current.details.fused_from || 0) + 1;
      // Späterer Endzeitpunkt übernehmen
      current.peak_ts = next.ts;
    } else {
      // Neues fused Event beginnen
      finalizeFused(current);
      fused.push(current);
      current = { ...next };
    }
  }
  finalizeFused(current);
  fused.push(current);

  return fused;
}

function finalizeFused(e) {
  if (!e.types) e.types = [e.type];
  if (!e.sources) e.sources = [e.source];
  // Fused Score: Basis 40 + pro zusätzlichem Typ +10, max 100
  const base = e.source === 'fused' ? 50 : 40;
  e.score = Math.min(100, base + (e.types.length - 1) * 10);
  e.source = 'fused';
  e.event_type = e.types[0];
}

export function fusedScore(events) {
  const fused = fuseEvents(events);
  if (!fused.length) return 0;
  return Math.max(...fused.map((e) => e.score || 0));
}
