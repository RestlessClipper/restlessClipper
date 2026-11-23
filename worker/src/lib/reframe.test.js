import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCrop, pickPrimarySubject, computeCropTrack, cropFilter, reframeFilter } from './reframe.js';

test('Crop: zentriert auf Subjekt', () => {
  const crop = computeCrop({ subjectX: 960 }); // Mitte eines 1920-Bildes
  assert.equal(crop.width, Math.round(1080 * 1080 / 1920)); // 1080 * 1080/1920 ≈ 608
  assert.equal(crop.height, 1080);
  assert.equal(crop.y, 0);
  assert.ok(crop.centerX <= 1920 - crop.width);
});

test('Crop: klemmt am linken Rand', () => {
  const crop = computeCrop({ subjectX: 10 });
  assert.equal(crop.x, 0);
});

test('Crop: klemmt am rechten Rand', () => {
  const crop = computeCrop({ subjectX: 1910 });
  const maxX = 1920 - crop.width;
  assert.equal(crop.x, maxX);
});

test('Crop: Dead Zone verhindert kleine Sprünge', () => {
  const first = computeCrop({ subjectX: 960 });
  const second = computeCrop({ subjectX: 990, previousX: first.centerX }); // 30px < 80px dead zone
  assert.equal(second.centerX, first.centerX);
});

test('Crop: Glättung bei größerer Bewegung', () => {
  const first = computeCrop({ subjectX: 960 });
  const second = computeCrop({ subjectX: 860, previousX: first.centerX }); // 100px
  assert.ok(second.centerX < first.centerX, 'bewegt sich nach links');
  assert.ok(second.centerX > first.centerX - 100, 'aber geglättet, nicht voll');
});

test('pickPrimarySubject: Gesicht hat Priorität', () => {
  const subjects = [
    { type: 'game', x: 500, confidence: 0.9 },
    { type: 'face', x: 1200, confidence: 0.6 },
  ];
  assert.equal(pickPrimarySubject(subjects).type, 'face');
});

test('pickPrimarySubject: ohne Gesicht Spielgeschehen', () => {
  const subjects = [{ type: 'game', x: 500, confidence: 0.9 }];
  assert.equal(pickPrimarySubject(subjects).type, 'game');
});

test('pickPrimarySubject: leer', () => {
  assert.equal(pickPrimarySubject([]), null);
  assert.equal(pickPrimarySubject(null), null);
});

test('computeCropTrack: glättet über Frames', () => {
  const frames = [
    { ts: 't0', subjects: [{ type: 'face', x: 900, confidence: 0.9 }] },
    { ts: 't1', subjects: [{ type: 'face', x: 950, confidence: 0.9 }] },
    { ts: 't2', subjects: [{ type: 'face', x: 700, confidence: 0.9 }] },
  ];
  const track = computeCropTrack(frames);
  assert.equal(track.length, 3);
  assert.ok(track[0].crop);
  assert.ok(track.every((t) => t.crop));
});

test('cropFilter: erzeugt gültigen ffmpeg-Filter', () => {
  const f = cropFilter({ x: 100, y: 0, width: 607, height: 1080 });
  assert.equal(f, 'crop=607:1080:100:0');
});

test('reframeFilter: crop + scale', () => {
  const f = reframeFilter({ x: 100, y: 0, width: 607, height: 1080 });
  assert.ok(f.includes('crop=607:1080:100:0'));
  assert.ok(f.includes('scale=1080:1920'));
});
