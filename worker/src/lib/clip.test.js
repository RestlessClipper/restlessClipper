import test from 'node:test';
import assert from 'node:assert/strict';
import { planClipWindow, relativeSeconds, isSourceKindAllowed, clipJobKey } from './clip.js';

test('planClipWindow: symmetrischer Kontext um Peak', () => {
  const w = planClipWindow({ peakSeconds: 100, sourceDuration: 300 });
  assert.equal(w.start, 95);
  assert.equal(w.end, 105);
  assert.equal(w.duration, 10);
});

test('planClipWindow: klemmt am Videoanfang', () => {
  const w = planClipWindow({ peakSeconds: 2, sourceDuration: 300 });
  assert.equal(w.start, 0);
  assert.equal(w.clampedStart, true);
  assert.ok(w.end - w.start >= 8, 'Mindestlänge eingehalten');
});

test('planClipWindow: klemmt am Videoende', () => {
  const w = planClipWindow({ peakSeconds: 298, sourceDuration: 300 });
  assert.equal(w.end, 300);
  assert.equal(w.clampedEnd, true);
  assert.ok(w.end - w.start >= 8, 'Mindestlänge eingehalten');
  assert.ok(w.start <= 298 && w.end >= 298, 'Peak enthalten');
});

test('planClipWindow: respektiert Höchstlänge', () => {
  const w = planClipWindow({ peakSeconds: 100, sourceDuration: 300, preRoll: 60, postRoll: 60, maxSeconds: 45 });
  assert.ok(w.duration <= 45);
  assert.ok(w.start <= 100 && w.end >= 100, 'Peak enthalten');
});

test('planClipWindow: sehr kurze Quelle', () => {
  const w = planClipWindow({ peakSeconds: 3, sourceDuration: 6 });
  assert.equal(w.start, 0);
  assert.equal(w.end, 6);
});

test('planClipWindow: ungültige Eingaben werfen', () => {
  assert.throws(() => planClipWindow({ peakSeconds: 1, sourceDuration: 0 }));
  assert.throws(() => planClipWindow({ peakSeconds: -1, sourceDuration: 10 }));
});

test('relativeSeconds: rechnet ISO in Sekunden um', () => {
  const s = relativeSeconds('2026-01-01T00:01:10.000Z', '2026-01-01T00:01:00.000Z');
  assert.equal(s, 10);
});

test('isSourceKindAllowed: nur autorisierte Typen', () => {
  assert.equal(isSourceKindAllowed('streamer_file'), true);
  assert.equal(isSourceKindAllowed('authorized_feed'), true);
  assert.equal(isSourceKindAllowed('published_vod'), true);
  assert.equal(isSourceKindAllowed('scraped_stream'), false);
  assert.equal(isSourceKindAllowed(''), false);
  assert.equal(isSourceKindAllowed(null), false);
});

test('clipJobKey: stabil und eindeutig', () => {
  assert.equal(clipJobKey({ streamerId: 'trymacs', eventId: 7 }), 'clip:trymacs:7');
  assert.notEqual(clipJobKey({ streamerId: 'a', eventId: 1 }), clipJobKey({ streamerId: 'b', eventId: 1 }));
});
