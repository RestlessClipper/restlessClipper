import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSubtitleCards, wrapText, checkSafeZone, subtitleBox, generateAssSubtitles, generateViralAssSubtitles } from './subtitles.js';

test('Subtitle: max 3 Wörter pro Karte', () => {
  const words = [
    { start: 0, end: 0.5, word: 'Das' },
    { start: 0.5, end: 1, word: 'ist' },
    { start: 1, end: 1.5, word: 'ein' },
    { start: 1.5, end: 2, word: 'Test' },
    { start: 2, end: 2.5, word: 'mit' },
    { start: 2.5, end: 3, word: 'sechs' },
    { start: 3, end: 3.5, word: 'Wörtern' },
  ];
  const cards = buildSubtitleCards(words);
  assert.equal(cards.length, 3); // 3+3+1
  assert.equal(cards[0].text, 'Das ist ein');
  assert.equal(cards[1].text, 'Test mit sechs');
  assert.equal(cards[2].text, 'Wörtern');
});

test('Subtitle: max 22 Zeichen pro Zeile (Einzelwort länger als Limit)', () => {
  const words = [
    { start: 0, end: 0.5, word: 'Diesistsehrlangeswort' },
    { start: 0.5, end: 1, word: 'kurz' },
  ];
  const cards = buildSubtitleCards(words, { max_chars_per_line: 10 });
  assert.ok(cards[0].lines.length >= 1);
  // Ein einzelnes Wort, das länger ist als das Limit, wird nicht gebrochen (Wrap arbeitet Wort-weise)
  assert.equal(cards[0].lines[0], 'Diesistsehrlangeswort');
});

test('Subtitle: keine Überlappung zwischen Karten', () => {
  const words = [
    { start: 0, end: 10, word: 'A' },
    { start: 1, end: 2, word: 'B' },
    { start: 2, end: 3, word: 'C' },
    { start: 2.5, end: 3.5, word: 'D' },
    { start: 3, end: 4, word: 'E' },
    { start: 3.5, end: 4.5, word: 'F' },
  ];
  const cards = buildSubtitleCards(words);
  for (let j = 1; j < cards.length; j++) {
    assert.ok(cards[j].start >= cards[j - 1].end - 0.05, `Karte ${j} überlappt vorherige`);
  }
});

test('wrapText: bricht bei Zeichenlimit', () => {
  const lines = wrapText('Dies ist ein langer Text für den Test', 10);
  assert.ok(lines.every((l) => l.length <= 10));
});

test('checkSafeZone: Untere 20% verletzt', () => {
  const box = { x: 100, y: 1600, width: 400, height: 200 }; // y+h=1800 > 1536 (1920*0.8)
  const r = checkSafeZone(box);
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.includes('bottom')));
});

test('checkSafeZone: Rechte 15% verletzt', () => {
  const box = { x: 900, y: 500, width: 250, height: 100 }; // x+w=1150 > 918 (1080*0.85)
  const r = checkSafeZone(box);
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.includes('right')));
});

test('checkSafeZone: Obere 8% verletzt', () => {
  const box = { x: 100, y: 50, width: 200, height: 50 }; // y=50 < 153.6 (1920*0.08)
  const r = checkSafeZone(box);
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.includes('top')));
});

test('checkSafeZone: alles im Safe', () => {
  const box = { x: 200, y: 200, width: 600, height: 200 }; // alles innerhalb
  const r = checkSafeZone(box);
  assert.equal(r.ok, true);
});

test('subtitleBox: zentriert', () => {
  const box = subtitleBox(600, 200);
  assert.equal(box.x, (1080 - 600) / 2);
  assert.equal(box.width, 600);
  assert.equal(box.height, 200);
});

test('Viral-Captions: ein Event pro Wort, gross geschrieben, Highlight, Safe-Margin', () => {
  const words = [
    { start: 0, end: 0.4, word: 'Ich' },
    { start: 0.4, end: 0.8, word: 'bin' },
    { start: 0.8, end: 1.4, word: 'gehyped' },
  ];
  const ass = generateViralAssSubtitles(words);
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(dialogues.length, 3);
  assert.ok(ass.includes('Style: Viral,'));
  assert.ok(ass.includes(',520,1'), 'MarginV 520 (oberhalb untere 20%)');
  assert.ok(dialogues[1].includes('BIN'), 'aktuelles Wort gross geschrieben');
  assert.ok(dialogues[1].includes('\\c&H002AD5E3&'), 'Highlight-Farbe (BGR) fuer aktuelles Wort');
  assert.ok(dialogues[1].includes('ICH') && dialogues[1].includes('GEHYPED'), 'Kontextwoerter sichtbar');
});

test('generateAssSubtitles: erzeugt ASS-Header und Dialogue', () => {
  const cards = [
    { start: 0, end: 1.5, text: 'Hallo Welt', lines: ['Hallo Welt'], highlight_word_index: null },
  ];
  const ass = generateAssSubtitles(cards);
  assert.ok(ass.includes('[Script Info]'));
  assert.ok(ass.includes('[V4+ Styles]'));
  assert.ok(ass.includes('[Events]'));
  assert.ok(ass.includes('Dialogue: 0,'));
  assert.ok(ass.includes('Hallo Welt'));
});
