import test from 'node:test';
import assert from 'node:assert/strict';
import { runQC, parseBlackDetect, qcDecision } from './qc.js';

const validProbe = {
  streams: [
    { codec_type: 'video', width: 1080, height: 1920, codec_name: 'h264' },
    { codec_type: 'audio', codec_name: 'aac', bit_rate: '128000' },
  ],
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '22' },
};

test('QC: gültiger Clip besteht alle Checks (ohne Untertitel)', () => {
  const clip = { id: 1, duration_seconds: 22 };
  const r = runQC(clip, validProbe);
  assert.equal(r.passed, true);
  assert.ok(r.score >= 70);
  assert.ok(r.checks.every((c) => c.status === 'passed' || c.status === 'skipped'));
});

test('QC: Clip mit Untertitelstil aber ohne Beweis fehlschlägt', () => {
  const clip = { id: 1, duration_seconds: 22, subtitle_style: 'word_pop' };
  const r = runQC(clip, validProbe);
  assert.equal(r.passed, false);
  assert.ok(r.checks.find((c) => c.name === 'Untertitel').status === 'failed');
});

test('QC: Clip mit Untertitelstil + Beweis besteht', () => {
  const clip = { id: 1, duration_seconds: 22, subtitle_style: 'word_pop' };
  const r = runQC(clip, validProbe, { subtitles_present: true });
  assert.equal(r.passed, true);
});

test('QC: falsches Seitenverhältnis', () => {
  const probe = { ...validProbe, streams: [{ codec_type: 'video', width: 1920, height: 1080, codec_name: 'h264' }] };
  const r = runQC({ id: 2, duration_seconds: 22 }, probe);
  assert.equal(r.passed, false);
  assert.ok(r.checks.find((c) => c.name === 'Auflösung & Seitenverhältnis').status === 'failed');
});

test('QC: keine Audiospur', () => {
  const probe = { ...validProbe, streams: [{ codec_type: 'video', width: 1080, height: 1920, codec_name: 'h264' }] };
  const r = runQC({ id: 3, duration_seconds: 22 }, probe);
  assert.equal(r.passed, false);
  assert.ok(r.checks.find((c) => c.name === 'Audiospur').status === 'failed');
});

test('QC: zu kurzer Clip', () => {
  const r = runQC({ id: 4, duration_seconds: 3 }, validProbe);
  assert.equal(r.passed, false);
  assert.ok(r.checks.find((c) => c.name === 'Clip-Länge').status === 'failed');
});

test('QC: langer Clip (kein Max-Limit mehr) besteht die Dauer-Check', () => {
  const r = runQC({ id: 5, duration_seconds: 100 }, validProbe);
  assert.equal(r.passed, true);
  assert.ok(r.checks.find((c) => c.name === 'Clip-Länge').status === 'passed');
});

test('QC: schwarzer Bereich zu hoch', () => {
  const r = runQC({ id: 6, duration_seconds: 22 }, validProbe, { black_pct: 30 });
  assert.equal(r.passed, false);
});

test('parseBlackDetect: extrahiert schwarze Dauer', () => {
  const out = '[Parsed_blackdetect_0 @ ...] black_duration:1.5 black_start:10.2\nblack_duration:0.8 black_start:20.1';
  const pct = parseBlackDetect(out);
  assert.ok(pct > 0);
});

test('parseBlackDetect: leere Ausgabe', () => {
  assert.equal(parseBlackDetect(''), 0);
  assert.equal(parseBlackDetect(null), 0);
});

test('qcDecision: pass/reprocess/reject', () => {
  assert.equal(qcDecision({ passed: true, score: 90 }), 'pass');
  assert.equal(qcDecision({ passed: false, score: 60 }), 'reprocess');
  assert.equal(qcDecision({ passed: false, score: 30 }), 'reject');
});
