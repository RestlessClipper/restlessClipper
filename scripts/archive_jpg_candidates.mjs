#!/usr/bin/env node
// Archiviert Clip-Kandidaten, deren source_url noch eine JPG-Thumbnail-URL ist
// (Altlast aus der Zeit vor dem Helix-url-Fix). PATCH status=archived ueber die API.

const API_BASE = process.env.API_BASE || 'https://gta-clipping-platform.gta-clipping-worker.workers.dev';

const { clips } = await (await fetch(`${API_BASE}/api/clips?status=candidate&limit=200`)).json();
const jpg = clips.filter((c) => (c.source_url || '').endsWith('.jpg'));
console.log(`Kandidaten: ${clips.length}, mit JPG-source_url: ${jpg.length}`);

for (const c of jpg) {
  const res = await fetch(`${API_BASE}/api/clips/${c.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'archived' }),
  });
  console.log(`archived clip ${c.id} (${c.streamer_id}) -> HTTP ${res.status}`);
}
console.log('Fertig.');
