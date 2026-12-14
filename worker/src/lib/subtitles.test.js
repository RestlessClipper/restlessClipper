import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSubtitleCards, wrapText, checkSafeZone, subtitleBox, generateAssSubtitles, generateViralAssSubtitles, generateRefAssSubtitles } from './subtitles.js';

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

test('Viral-Captions: Phrase bleibt stehen, mittig an der Naht, Highlight wandert', () => {
  const words = [
    { start: 0, end: 0.3, word: 'Ich' },
    { start: 0.3, end: 0.6, word: 'bin' },
    { start: 0.6, end: 0.9, word: 'gehyped' },
  ];
  const ass = generateViralAssSubtitles(words);
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(dialogues.length, 3);
  assert.ok(ass.includes('Style: Viral,'));
  assert.ok(dialogues[0].includes('\\pos(540,745)'), 'zentriert im Nahtband unterhalb der Banner-Box');
  assert.ok(dialogues[1].includes('BIN'), 'aktuelles Wort gross geschrieben');
  assert.ok(dialogues[1].includes('\\c&H002AD5E3&'), 'Highlight-Farbe (BGR) fuer aktuelles Wort');
  assert.ok(dialogues[1].includes('ICH') && dialogues[1].includes('BIN'), 'max. 2 Woerter pro Einblendung (Referenz)');
  // Zweite Phrase (nur "gehyped") bleibt mind. 1.15s stehen: Start 0.6 -> Ende >=1.75
  assert.ok(dialogues[2].includes('0:00:01.75'), 'Phrase bleibt stehen (nicht so schnell weg)');
});

test('Viral-Captions: Events ueberlappen nie (auch bei schnellem Sprechen)', () => {
  const t = (hms) => { const [h, m, s] = hms.split(':').map(Number); return h * 3600 + m * 60 + s; };
  const words = [];
  let now = 0;
  for (let i = 0; i < 12; i++) { words.push({ start: now, end: now + 0.18, word: `W${i}` }); now += 0.22; }
  const ass = generateViralAssSubtitles(words);
  const times = ass.split('\n').filter((l) => l.startsWith('Dialogue:'))
    .map((l) => l.split(',').slice(1, 3).map(t));
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i][0] >= times[i - 1][1] - 1e-9, `Event ${i} ueberlappt das vorherige`);
  }
  assert.ok(!ass.includes('\\fad'), 'keine Fades (Referenz: harte Schnitte)');
});

test('Viral single_word: ein Wort pro Event, weiss ohne Highlight-Tag, Position rechts der Mitte', () => {
  const words = [
    { start: 0, end: 0.4, word: 'Einfach' },
    { start: 0.5, end: 1.0, word: 'machen!' },
  ];
  const ass = generateViralAssSubtitles(words, { single_word: true, font_size: 170, pos_x: 650, pos_y: 700 });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(dialogues.length, 2);
  assert.ok(dialogues[0].includes('EINFACH'), 'einzelnes Wort gross');
  assert.ok(dialogues[1].includes('MACHEN!'), 'naechstes Wort einzeln');
  assert.ok(!dialogues[0].includes('\\c&H'), 'kein Farb-Highlight-Tag (alles weiss wie Referenz)');
  assert.ok(dialogues[0].includes('\\pos(650,700)'), 'Position rechts der Mitte an der Naht');
  assert.ok(ass.includes(',170,'), 'Schriftgroesse 170');
});

test('Ref-Captions: Karaoke-Layer (Basis + Farb-Box + Wort) linksbuendig, kein Overlap', () => {
  const words = [
    { start: 0, end: 0.3, word: 'Ich' },
    { start: 0.35, end: 0.7, word: 'bin' },
    { start: 0.75, end: 1.2, word: 'sehr' },
    { start: 1.25, end: 1.8, word: 'gehyped.' },
    { start: 3.0, end: 3.4, word: 'Los' },
    { start: 3.4, end: 3.9, word: 'gehts!' },
  ];
  const ass = generateRefAssSubtitles(words);
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  const base = dialogues.filter((l) => l.includes(',RefCaption,'));
  const boxes = dialogues.filter((l) => l.includes(',RefBox,'));
  const wordEvs = dialogues.filter((l) => l.includes(',RefWord,'));
  assert.equal(dialogues.length, 10); // 2 Basis + 6 Boxen + 6 Worte
  assert.equal(base.length, 2);
  assert.equal(boxes.length, 4);
  assert.equal(wordEvs.length, 4);
  assert.ok(base[0].includes('\\pos(540,545)'), 'linksbundig ueber der Headline-Box');
  assert.ok(boxes[1].includes('\\p1') && boxes[1].includes('&H00F755A8&'), 'Farb-Box (lila) hinter dem Wort');
  assert.ok(wordEvs[1].includes('sehr') && wordEvs[1].includes('469,515'), 'Wort an gemessener X-Position (Arial-Metriken x0.9)');
  const t = (hms) => { const [h, m, s] = hms.split(':').map(Number); return h * 3600 + m * 60 + s; };
  const wTimes = wordEvs.map((l) => l.split(',').slice(1, 3).map(t));
  for (let i = 1; i < wTimes.length; i++) assert.ok(wTimes[i][0] >= wTimes[i - 1][1] - 1e-9, 'Wort-Events ueberlappen nie');
  const bTimes = base.map((l) => l.split(',').slice(1, 3).map(t));
  assert.ok(bTimes[0][1] >= 1.8 && bTimes[0][1] <= 2.1, 'Fragment folgt Sprechtempo (+0.25s Schweif, keine kuenstliche Haltezeit)');
  assert.ok(!base[0].includes('ICH') && base[0].includes('Ich bin sehr gehyped.'), 'Satz-Schreibweise');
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
