import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudioSegments, audioEventScore } from './audio.js';

test('Audio: Lautstärke-Spike erkannt', () => {
  const segs = [
    { ts: 't0', meanVolume: -30, maxVolume: -25, speechProb: 0.1 },
    { ts: 't1', meanVolume: -10, maxVolume: -5,  speechProb: 0.1 }, // Spike
    { ts: 't2', meanVolume: -30, maxVolume: -25, speechProb: 0.1 },
  ];
  const ev = analyzeAudioSegments(segs);
  assert.ok(ev.some((e) => e.type === 'loudness_spike'));
});

test('Audio: Kein Spike bei gleichmäßig leiser Lautstärke', () => {
  const segs = Array.from({ length: 10 }, (_, i) => ({
    ts: `t${i}`, meanVolume: -30, maxVolume: -25, speechProb: 0.1,
  }));
  const ev = analyzeAudioSegments(segs);
  assert.equal(ev.length, 0);
});

test('Audio: Sprechphase bei hoher speechProb über mehrere Fenster', () => {
  const segs = Array.from({ length: 5 }, (_, i) => ({
    ts: `t${i}`, meanVolume: -20, maxVolume: -15, speechProb: 0.8,
  }));
  const ev = analyzeAudioSegments(segs);
  assert.ok(ev.some((e) => e.type === 'speech_phase'));
});

test('Audio: Keine Sprechphase bei geringer speechProb', () => {
  const segs = Array.from({ length: 5 }, (_, i) => ({
    ts: `t${i}`, meanVolume: -20, maxVolume: -15, speechProb: 0.3,
  }));
  const ev = analyzeAudioSegments(segs);
  assert.equal(ev.length, 0);
});

test('Audio: Stille nach lautem Abschnitt', () => {
  const segs = [
    { ts: 't0', meanVolume: -10, maxVolume: -5, speechProb: 0.1 },
    { ts: 't1', meanVolume: -50, maxVolume: -55, speechProb: 0.1 },
  ];
  const ev = analyzeAudioSegments(segs);
  assert.ok(ev.some((e) => e.type === 'silence_after_event'));
});

test('audioEventScore: mehrere Typen erhöhen Score', () => {
  const single = [{ type: 'loudness_spike' }];
  const multi = [{ type: 'loudness_spike' }, { type: 'speech_phase' }, { type: 'silence_after_event' }];
  assert.ok(audioEventScore(multi) > audioEventScore(single));
  assert.equal(audioEventScore([]), 0);
});
