import test from 'node:test';
import assert from 'node:assert/strict';
import { fuseEvents, fusedScore } from './fusion.js';

const t = (ms) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + ms).toISOString();

test('Fusion: nah beieinanderliegende Ereignisse werden vereint', () => {
  const events = [
    { ts: t(0), type: 'loudness_spike', source: 'audio', confidence: 0.8 },
    { ts: t(3000), type: 'scene_change', source: 'video', confidence: 0.7 },
  ];
  const fused = fuseEvents(events);
  assert.equal(fused.length, 1);
  assert.equal(fused[0].source, 'fused');
  assert.deepEqual(fused[0].types, ['loudness_spike', 'scene_change']);
  assert.ok(fused[0].score > 40);
});

test('Fusion: weit auseinanderliegende Ereignisse bleiben getrennt', () => {
  const events = [
    { ts: t(0), type: 'loudness_spike', source: 'audio', confidence: 0.8 },
    { ts: t(20000), type: 'scene_change', source: 'video', confidence: 0.7 }, // 20s später
  ];
  const fused = fuseEvents(events);
  assert.equal(fused.length, 2);
});

test('Fusion: leerer Array', () => {
  assert.deepEqual(fuseEvents([]), []);
});

test('fusedScore: max über fused Events', () => {
  const events = [
    { ts: t(0), type: 'a', source: 'x', confidence: 0.5 },
    { ts: t(3000), type: 'b', source: 'y', confidence: 0.6 },
  ];
  const s = fusedScore(events);
  assert.ok(s >= 50);
  assert.ok(s <= 100);
});
