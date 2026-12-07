import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLayout, splitRegions, splitFilter, isPlausibleFacecam } from './layout.js';

test('pickLayout: Gaming -> split', () => {
  assert.equal(pickLayout('Grand Theft Auto V'), 'split');
  assert.equal(pickLayout('Minecraft'), 'split');
  assert.equal(pickLayout('Fortnite'), 'split');
});

test('pickLayout: Just Chatting -> facecam', () => {
  assert.equal(pickLayout('Just Chatting'), 'facecam');
  assert.equal(pickLayout('just chatting'), 'facecam');
  assert.equal(pickLayout('IRL'), 'facecam');
  assert.equal(pickLayout('Sports'), 'facecam');
  assert.equal(pickLayout('Sports - Football'), 'facecam');
});

test('pickLayout: unbekannt/leer -> split', () => {
  assert.equal(pickLayout(''), 'split');
  assert.equal(pickLayout(null), 'split');
  assert.equal(pickLayout(undefined), 'split');
});

test('splitRegions: Vollbild wird lueckenlos gefuellt', () => {
  const r = splitRegions();
  assert.equal(r.facecam.y, 0);
  assert.equal(r.screen.y + r.screen.height, 1920);
  assert.ok(r.facecam.height > 0 && r.screen.height > 0);
  assert.ok(r.captionsY >= r.facecam.height);
});

test('splitFilter: enthaelt crops, scales und vstack', () => {
  const f = splitFilter({
    facecam_src: { x: 0, y: 0, w: 640, h: 360 },
    screen_src: { x: 0, y: 0, w: 1280, h: 720 },
  });
  assert.ok(f.includes('crop=640:360:0:0'));
  assert.ok(f.includes('crop=1280:720:0:0'));
  assert.ok(f.includes('vstack=inputs=2'));
  assert.ok(f.endsWith('[v]'));
});

test('isPlausibleFacecam: gueltige Ecke', () => {
  // 640x360 links oben in 1920x1080
  assert.equal(isPlausibleFacecam({ x: 0, y: 0, w: 640, h: 360 }, 1920, 1080), true);
});

test('isPlausibleFacecam: Vollbild ist keine Facecam', () => {
  assert.equal(isPlausibleFacecam({ x: 0, y: 0, w: 1920, h: 1080 }, 1920, 1080), false);
});

test('isPlausibleFacecam: unplausibles Seitenverhaeltnis', () => {
  assert.equal(isPlausibleFacecam({ x: 0, y: 0, w: 100, h: 400 }, 1920, 1080), false);
});
