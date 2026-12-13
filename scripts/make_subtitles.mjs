#!/usr/bin/env node
// Baut aus einem Whisper-JSON (mit word_timestamps) eine ASS-Untertitelddatei
// fuer den ffmpeg ass-Filter. Optionaler Hook-Text oben (sicherer Bereich).
//
// Env: TRANSCRIPT=<whisper.json>  OUT=<ziel.ass>
//      HOOK_TEXT=<Text>           HOOK_END=<Sekunden, Default 2.5>

import fs from 'node:fs';
import { buildSubtitleCards, generateAssSubtitles, generateViralAssSubtitles, generateRefAssSubtitles } from '../worker/src/lib/subtitles.js';

const TRANSCRIPT = process.env.TRANSCRIPT;
const OUT = process.env.OUT || './subs.ass';
const HOOK_TEXT = process.env.HOOK_TEXT || '';
const HOOK_END = Number(process.env.HOOK_END || 2.5);

if (!TRANSCRIPT) {
  console.error('FEHLER: TRANSCRIPT nicht gesetzt');
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(TRANSCRIPT, 'utf8'));
const OFFSET_SEC = Number(process.env.OFFSET_SEC || 0); // z.B. Schwarz-Intro weggeschnitten
const words = (data.segments || [])
  .flatMap((s) => s.words || [])
  .filter((w) => w.word && w.word.trim())
  .map((w) => ({ start: Number(w.start) - OFFSET_SEC, end: Number(w.end) - OFFSET_SEC, word: w.word }))
  .filter((w) => w.end > 0)
  .map((w) => ({ ...w, start: Math.max(0, w.start) }));

const STYLE = process.env.STYLE || 'cards';
const cards = buildSubtitleCards(words);
let ass = STYLE === 'viral'
  ? generateViralAssSubtitles(words, { single_word: true, font_size: 170, pos_x: 650, pos_y: 730 })
  : STYLE === 'ref'
    ? generateRefAssSubtitles(words)
    : generateAssSubtitles(cards);

if (HOOK_TEXT) {
  // Banner-Box an der Naht zwischen Facecam und Spiel (Referenz-Stil):
  // weisser Kasten, schwarzer fetter Text, zentriert bei y=634 (Split-Naht 33%).
  // Ohne HOOK_END dauerhaft sichtbar wie in den Referenzen.
  const hookStyle = 'Style: Banner,Montserrat ExtraBold,62,&H00FFFFFF,&H000000FF,&H00261FE8,&H80000000,1,1,0,0,100,100,0,0,3,18,0,5,40,40,0,1';
  ass = ass.replace('\n[Events]', `\n${hookStyle}\n[Events]`);
  const endFmt = process.env.HOOK_END
    ? `0:${String(Math.floor(HOOK_END / 60)).padStart(2, '0')}:${String(Math.floor(HOOK_END % 60)).padStart(2, '0')}.00`
    : '9:59:59.00';
  const dialogue = `Dialogue: 0,0:00:00.00,${endFmt},Banner,,0,0,0,,{\\an5\\pos(540,560)}${HOOK_TEXT}`;
  ass = ass.replace(/(Format: Layer[^\n]*\n)/, `$1${dialogue}\n`);
}

fs.writeFileSync(OUT, ass, 'utf8');
console.log(`OK ${cards.length} Karten -> ${OUT} (Hook: ${HOOK_TEXT ? 'ja' : 'nein'})`);
