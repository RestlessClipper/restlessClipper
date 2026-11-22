import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideoFrames, videoEventScore } from './video.js';

test('Video: Szenenwechsel erkannt', () => {
  const frames = [
    { ts: 't0', sceneChange: 0.05, motion: 0.05, faces: 0, faceConfidence: 0, gtaHud: false },
    { ts: 't1', sceneChange: 0.45, motion: 0.1, faces: 0, faceConfidence: 0, gtaHud: false },
  ];
  const ev = analyzeVideoFrames(frames);
  assert.ok(ev.some((e) => e.type === 'scene_change'));
});

test('Video: Bewegung erkannt', () => {
  const frames = [
    { ts: 't0', sceneChange: 0.05, motion: 0.05, faces: 0, faceConfidence: 0, gtaHud: false },
    { ts: 't1', sceneChange: 0.05, motion: 0.3, faces: 0, faceConfidence: 0, gtaHud: false },
  ];
  const ev = analyzeVideoFrames(frames);
  assert.ok(ev.some((e) => e.type === 'motion'));
});

test('Video: Gesicht mit hoher Confidence', () => {
  const frames = [
    { ts: 't0', sceneChange: 0.05, motion: 0.05, faces: 1, faceConfidence: 0.8, gtaHud: false },
    { ts: 't1', sceneChange: 0.05, motion: 0.05, faces: 1, faceConfidence: 0.4, gtaHud: false }, // zu niedrig
  ];
  const ev = analyzeVideoFrames(frames);
  const faces = ev.filter((e) => e.type === 'face');
  assert.equal(faces.length, 1);
});

test('Video: GTA-HUD erkannt', () => {
  const frames = [{ ts: 't0', sceneChange: 0.05, motion: 0.05, faces: 0, faceConfidence: 0, gtaHud: true }];
  const ev = analyzeVideoFrames(frames);
  assert.ok(ev.some((e) => e.type === 'gta_event'));
});

test('Video: Keine Ereignisse bei ruhigen Frames', () => {
  const frames = [{ ts: 't0', sceneChange: 0.05, motion: 0.05, faces: 0, faceConfidence: 0, gtaHud: false }];
  const ev = analyzeVideoFrames(frames);
  assert.equal(ev.length, 0);
});

test('videoEventScore: Score 0 bei leer, sonst >0', () => {
  assert.equal(videoEventScore([]), 0);
  assert.ok(videoEventScore([{ type: 'face' }]) > 0);
});
