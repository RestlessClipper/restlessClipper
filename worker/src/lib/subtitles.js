// ===========================================================================
// Untertitel-Engine (Phase 5): reine, testbare Logik.
// Wird in GitHub Actions ausgeführt (Whisper für Transkription, ffmpeg für
// Render). Cloudflare Workers dürfen wegen 10ms CPU-Limit keine Subtitle-
// Rendering durchführen.
//
// Regeln aus config/defaults.json (subtitles):
//  - max_words_per_card: 3 (max 3 Wörter pro Einblendung)
//  - max_chars_per_line: 22
//  - style: word_pop (gelb-grün, schwarzer Outline, wie Referenzen)
//  - safe_zone: bottom 20%, right 15%, top 8%
// ===========================================================================

import { all, run } from './db.js';

const DEFAULT_SUB_CONFIG = {
  style: 'word_pop',
  max_words_per_card: 3,
  max_chars_per_line: 22,
  safe_zone: { bottom_pct: 20, right_pct: 15, top_pct: 8 },
  font: 'Montserrat ExtraBold',
  font_color: '#ffffff',
  outline_color: '#000000',
  outline_width: 4,
  highlight_color: '#e3d52a', // gelb-grün wie Referenzen
  min_card_ms: 600,           // Karte mindestens 0.6s anzeigen
  max_card_ms: 2500,          // Karte maximal 2.5s
};

/**
 * Spracherkennungs-Segmente (Whisper) in Untertitel-Karten aufteilen.
 * Jede Karte: max 3 Wörter, max 22 Zeichen pro Zeile, zeitlich begrenzt.
 *
 * @param {Array<{start:number, end:number, word:string}[]>} wordSegments – wortgenaue Timestamps
 * @param {object} cfg – Subtitle-Konfiguration
 * @returns {Array<{start:number, end:number, text:string, lines:string[], highlight_word_index:number|null}>}
 */
export function buildSubtitleCards(wordSegments, cfg = null) {
  const DEFAULT_SUB_CONFIG = {
    style: 'word_pop',
    max_words_per_card: 3,
    max_chars_per_line: 22,
    safe_zone: { bottom_pct: 20, right_pct: 15, top_pct: 8 },
    font: 'Montserrat ExtraBold',
    font_color: '#ffffff',
    outline_color: '#000000',
    outline_width: 4,
    highlight_color: '#e3d52a',
    min_card_ms: 600,
    max_card_ms: 2500,
  };
  const c = { ...DEFAULT_SUB_CONFIG, ...(cfg || {}) };
  const cards = [];
  if (!wordSegments || !wordSegments.length) return cards;

  let i = 0;
  while (i < wordSegments.length) {
    // Gruppe: bis zu max_words_per_card Wörter
    const group = wordSegments.slice(i, i + c.max_words_per_card);
    const start = Number(group[0].start);
    let end = Number(group[group.length - 1].end);

    // Mindest- und Höchstdauer einer Karte
    if (end - start < c.min_card_ms / 1000) end = start + c.min_card_ms / 1000;
    if (end - start > c.max_card_ms / 1000) end = start + c.max_card_ms / 1000;

    const text = group.map((w) => w.word.trim()).join(' ');
    const lines = wrapText(text, c.max_chars_per_line);

    cards.push({
      start,
      end,
      text,
      lines,
      highlight_word_index: null, // vom Renderer gesetzt (aktuelles Wort)
    });
    i += group.length;
  }

  // Karten dürfen sich nicht überlappen (korrigiere falls nötig)
  for (let j = 1; j < cards.length; j++) {
    if (cards[j].start < cards[j - 1].end) {
      cards[j].start = cards[j - 1].end + 0.05;
    }
  }

  return cards;
}

/**
 * Text auf mehrere Zeilen umbrechen (max Zeichen pro Zeile).
 * @param {string} text
 * @param {number} maxChars
 * @returns {string[]}
 */
export function wrapText(text, maxChars = 22) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const w of words) {
    const trial = current ? current + ' ' + w : w;
    if (trial.length <= maxChars) {
      current = trial;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Prüft, ob ein Textfeld innerhalb der Safe Zone liegt.
 * @param {object} box – {x, y, width, height} in Pixel (1080x1920)
 * @param {object} cfg – Subtitle-Konfiguration mit safe_zone
 * @returns {{ok:boolean, violations:string[]}}
 */
export function checkSafeZone(box, cfg = DEFAULT_SUB_CONFIG) {
  const c = { ...DEFAULT_SUB_CONFIG, ...cfg };
  const violations = [];
  const canvasW = 1080;
  const canvasH = 1920;

  // Untere 20%: TikTok-UI (Caption, Musik, etc.)
  const bottomLimit = canvasH * (1 - c.safe_zone.bottom_pct / 100);
  if (box.y + box.height > bottomLimit) {
    violations.push(`bottom: ${Math.round(box.y + box.height)}px > ${Math.round(bottomLimit)}px`);
  }
  // Rechte 15%: Interaktionen (Like, Kommentar, Teilen)
  const rightLimit = canvasW * (1 - c.safe_zone.right_pct / 100);
  if (box.x + box.width > rightLimit) {
    violations.push(`right: ${Math.round(box.x + box.width)}px > ${Math.round(rightLimit)}px`);
  }
  // Obere 8%: TikTok-UI (Benutzername, Musik)
  const topLimit = canvasH * (c.safe_zone.top_pct / 100);
  if (box.y < topLimit) {
    violations.push(`top: ${box.y}px < ${Math.round(topLimit)}px`);
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Berechnet den Anzeige-Box-Bereich für eine Untertitelkarte.
 * Zentriert horizontal, vertikal ca. 60% von oben (Standard für TikTok-Untertitel).
 * @param {number} cardWidth
 * @param {number} cardHeight
 * @returns {{x:number, y:number, width:number, height:number}}
 */
export function subtitleBox(cardWidth, cardHeight) {
  return {
    x: Math.round((1080 - cardWidth) / 2),
    y: Math.round(1920 * 0.55 - cardHeight / 2),
    width: cardWidth,
    height: cardHeight,
  };
}

/**
 * Generiert ASS-Untertitel-Datei (Advanced SubStation Alpha) für ffmpeg.
 * Jede Karte = ein Dialog-Eintrag mit wortgenauer Hervorhebung.
 * @param {Array} cards – aus buildSubtitleCards
 * @param {object} cfg – Konfiguration
 * @returns {string} ASS-Datei-Inhalt
 */
export function generateAssSubtitles(cards, cfg = DEFAULT_SUB_CONFIG) {
  const c = { ...DEFAULT_SUB_CONFIG, ...cfg };
  const header = `[Script Info]\nTitle: GTA Clipping\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,${c.font},70,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,${c.outline_width},0,2,0,0,400,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;

  const lines = cards.map((card) => {
    const start = formatAssTime(card.start);
    const end = formatAssTime(card.end);
    // Wort-für-Wort Hervorhebung: aktuelles Wort gelb, Rest weiß
    const words = card.text.split(/\s+/);
    const highlighted = words
      .map((w, idx) =>
        card.highlight_word_index !== null && idx === card.highlight_word_index
          ? `{\\c&H${c.highlight_color.slice(1)}&}${w}{\\c&HFFFFFF&}`
          : w
      )
      .join(' ');
    const text = `{\\an2}${highlighted}`;
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`;
  });

  return header + lines.join('\n') + '\n';
}

/**
 * Viral-Captions (Referenz-Stil): Wort fuer Wort gross und fett, das aktuelle
 * Wort gelb hervorgehoben, mit Nachbarwoertern als Kontext (max 3 Woerter).
 * Sitzt oberhalb der unteren 20% Safe Zone (MarginV 520 bei 1920 Hoehe).
 *
 * @param {Array<{start:number,end:number,word:string}>} wordSegments
 * @param {object} cfg – {font_size, margin_v, highlight_color('#RRGGBB'), font}
 * @returns {string} ASS-Datei-Inhalt
 */
export function generateViralAssSubtitles(wordSegments, cfg = {}) {
  const fontSize = cfg.font_size ?? 150;
  const font = cfg.font || 'Montserrat ExtraBold';
  const highlightRgb = String(cfg.highlight_color || '#e3d52a').replace('#', '');
  const toAssColor = (rgb) => `&H00${rgb.slice(4)}${rgb.slice(2, 4)}${rgb.slice(0, 2)}`.toUpperCase(); // RGB -> BGR
  const hl = toAssColor(highlightRgb);
  // Position: exakt im Nahtband zwischen den Screens (Referenzen EINFACH/GTA:
  // riesige Woerter auf der Naht). Banner-Box sitzt bei y=585, Captions zentriert
  // bei y=745 direkt unterhalb der Naht (634) - beide Elemente im Band um die Naht,
  // mit Abstand zueinander, damit nichts ueberlappt.
  const posY = cfg.pos_y ?? 745;
  const posX = cfg.pos_x ?? 540;
  const singleWord = cfg.single_word ?? false; // EINFACH-Stil: ein Wort pro Event, einfarbig weiss
  const header =
    `[Script Info]\nTitle: GTA Clipping Viral\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n` +
    `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: Viral,${font},${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,1,0,0,100,100,0,0,1,10,4,5,40,40,0,1\n\n` +
    `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;

  const words = (wordSegments || []).filter((w) => w.word && w.word.trim());

  // Phrasen bilden: max 2 Woerter (Referenz: 1-2 grosse Woerter pro Einblendung), Bruch bei Pause >0.55s
  // single_word: jedes Wort eigenes Event (EINFACH-Stil), kein Highlight, alles weiss
  const phrases = [];
  for (const w of words) {
    const cur = phrases[phrases.length - 1];
    const gap = cur ? Number(w.start) - Number(cur[cur.length - 1].end) : 0;
    if (!cur || cur.length >= (singleWord ? 1 : 2) || gap > 0.55) phrases.push([w]);
    else cur.push(w);
  }

  // Rohe Events sammeln (Highlight wandert wortweise durch die Phrase)
  const raw = [];
  phrases.forEach((phrase, pi) => {
    const pStart = Number(phrase[0].start);
    const nextPhrase = phrases[pi + 1];
    const hardEnd = nextPhrase ? Number(nextPhrase[0].start) - 0.08 : Infinity;
    // Phrase bleibt lesbar stehen: mind. 1.15s (Einzelwort 0.85s), nie in die naechste Phrase laufen
    const minHold = singleWord ? 0.85 : 1.15;
    const maxHold = singleWord ? 1.6 : 2.4;
    const pEnd = Math.min(
      Math.max(Number(phrase[phrase.length - 1].end), pStart + minHold),
      hardEnd === Infinity ? pStart + maxHold : Math.min(hardEnd, pStart + maxHold)
    );
    const phraseText = phrase.map((x) => x.word.trim().toUpperCase()).join(' ');
    // Einzeilig bleiben (kein Hochragen Richtung Banner): Schrift an Laenge anpassen
    const fitSize = phraseText.length > 11
      ? Math.max(84, Math.round(fontSize * 11 / phraseText.length))
      : fontSize;
    const fsTag = fitSize < fontSize ? `{\\fs${fitSize}}` : '';

    phrase.forEach((w, wi) => {
      const s = wi === 0 ? pStart : Math.max(pStart, Number(w.start) - 0.03);
      let e;
      if (wi < phrase.length - 1) {
        e = Math.min(pEnd, Math.max(s + 0.3, Number(phrase[wi + 1].start) - 0.02));
      } else {
        e = pEnd;
      }
      const text = singleWord
        ? phrase[0].word.trim().toUpperCase()
        : phrase
            .map((x, j) => {
              const t = x.word.trim().toUpperCase();
              return j === wi ? `{\\c${hl}&}${t}{\\c&H00FFFFFF&}` : t;
            })
            .join(' ');
      raw.push({ s, e, text, fsTag });
    });
  });

  // Garantiert ueberlappungsfrei (Referenz-Prinzip: immer nur EIN Event sichtbar,
  // harter Schnitt statt Fade): sequenziell klemmen, jedes Event beginnt fruehestens
  // am Ende des vorherigen und dauert mind. 0.08s.
  let prevEnd = 0;
  for (const ev of raw) {
    ev.s = Math.max(ev.s, prevEnd);
    ev.e = Math.max(ev.e, ev.s + 0.08);
    prevEnd = ev.e;
  }

  const lines = raw.map((ev) =>
    `Dialogue: 0,${formatAssTime(ev.s)},${formatAssTime(ev.e)},Viral,,0,0,0,,{\\an5\\pos(${posX},${posY})}${ev.fsTag}${ev.text}`
  );

  return header + lines.join('\n') + '\n';
}

/**
 * Referenz-Captions (Fitnacraft-Stil): Karaoke-Satzzeilen direkt ueber der
 * Banner-Box an der Split-Naht. Satz-Schreibweise, schwarzer fetter Text,
 * das aktuelle Wort wird lila hervorgehoben; die Zeile bleibt bis zum
 * naechsten Satzfragment stehen (kein Flackern, keine Ueberlappung).
 *
 * @param {Array<{start:number,end:number,word:string}>} wordSegments
 * @param {object} cfg – {font_size, pos_y, highlight_color('#RRGGBB'), font}
 * @returns {string} ASS-Datei-Inhalt
 */
export function generateRefAssSubtitles(wordSegments, cfg = {}) {
  const fontSize = cfg.font_size ?? 48;
  const font = cfg.font || 'Arial';
  const posY = cfg.pos_y ?? 545; // Mitte der Karaoke-Zeile, direkt ueber der Headline-Box (Naht 634)
  const posX = cfg.pos_x ?? 540; // zentriert wie in den Referenzen (Start variiert mit Zeilenlaenge)
  const highlightRgb = String(cfg.highlight_color || '#a855f7').replace('#', '');
  const toAssColor = (rgb) => `&H00${rgb.slice(4)}${rgb.slice(2, 4)}${rgb.slice(0, 2)}`.toUpperCase(); // RGB -> BGR
  const hl = toAssColor(highlightRgb);
  const header =
    `[Script Info]\nTitle: GTA Clipping Ref-Captions\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n` +
    `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: RefCaption,${font},${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,6,0,5,40,40,0,1\n` +
    `Style: RefWord,${font},${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,0,0,7,40,40,0,1\n` +
    `Style: RefBox,${font},${fontSize},${hl},&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,0,0,7,40,40,0,1\n\n` +
    `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;

  // Zeichenbreiten (Arial Bold = Liberation Sans metrisch kompatibel, Einheiten pro em=1000)
  const CHAR_W = { a:556,b:611,c:556,d:611,e:556,f:333,g:611,h:611,i:278,j:278,k:556,l:278,m:889,n:611,o:611,p:611,q:611,r:389,s:556,t:333,u:611,v:556,w:778,x:556,y:556,z:500,A:722,B:722,C:722,D:722,E:667,F:611,G:778,H:722,I:278,J:556,K:722,L:611,M:833,N:722,O:778,P:667,Q:778,R:722,S:667,T:611,U:722,V:667,W:944,X:667,Y:667,Z:611,'0':556,'1':556,'2':556,'3':556,'4':556,'5':556,'6':556,'7':556,'8':556,'9':556,'ä':556,'ö':611,'ü':611,'Ä':722,'Ö':778,'Ü':722,'ß':611,'.':278,',':278,'!':333,'?':611,"'":238,'-':333,' ':278 };
  // Faktor 0.9 empirisch: libass rendert die Glyphen schmaler als die Roh-Metriken
  const widthFactor = cfg.width_factor ?? 0.9;
  const textWidth = (t) => [...t].reduce((sum, ch) => sum + (CHAR_W[ch] ?? 600), 0) * fontSize / 1000 * widthFactor;
  const spaceW = textWidth(' ');

  const words = (wordSegments || []).filter((w) => w.word && w.word.trim());

  // Satzfragmente wie in den Referenzen: max. 4 Woerter, Bruch bei Pause >0.4s oder Satzende
  const chunks = [];
  for (const w of words) {
    const cur = chunks[chunks.length - 1];
    const prev = cur?.[cur.length - 1];
    const gap = prev ? Number(w.start) - Number(prev.end) : 0;
    const sentenceEnd = prev && /[.!?]$/.test(prev.word.trim());
    if (!cur || cur.length >= 4 || gap > 0.4 || sentenceEnd) chunks.push([w]);
    else cur.push(w);
  }

  const lines = [];
  const wordEvents = []; // fuer sequenzielles Klemmen der Highlight-Woerter
  chunks.forEach((chunk, ci) => {
    const cStart = Number(chunk[0].start);
    const next = chunks[ci + 1];
    const hardEnd = next ? Number(next[0].start) - 0.08 : Infinity;
    // Fragmentende: Sprechende +0.3s, mind. 1.6s lesbar stehen (Referenz-Tempo), gedeckelt durchs naechste Fragment
    const speechEnd = Number(chunk[chunk.length - 1].end);
    const desiredEnd = Math.max(speechEnd + 0.3, cStart + 1.6);
    const cEnd = hardEnd === Infinity ? desiredEnd : Math.min(desiredEnd, hardEnd);
    // Basis-Zeile (Layer 0): ganzes Fragment, weiss mit schwarzem Outline, zentriert
    const baseText = chunk.map((x) => x.word.trim()).join(' ');
    lines.push(
      `Dialogue: 0,${formatAssTime(cStart)},${formatAssTime(cEnd)},RefCaption,,0,0,0,,{\\an5\\pos(${posX},${posY})}${baseText}`
    );
    // Highlight pro Wort (jedes Wort einmal), Tempo gestreckt wo Platz ist:
    // Wunschdauer je Wort = max(Sprechdauer, 0.45s), proportional in die
    // Fragmentspanne [cStart, cEnd] eingepasst -> kein Ueberspringen, kein Ueberlappen.
    const wordXs = [];
    {
      let xc = posX - textWidth(baseText) / 2;
      for (const wx of chunk) { wordXs.push(xc); xc += textWidth(wx.word.trim()) + spaceW; }
    }
    const desired = chunk.map((w) => Math.max(Number(w.end) - Number(w.start), 0.45));
    const totalDesired = desired.reduce((a, b) => a + b, 0);
    const avail = Math.max(0.2, cEnd - cStart);
    const scale = totalDesired > avail ? avail / totalDesired : 1;
    let cursorT = cStart;
    chunk.forEach((w, wi) => {
      const s = cursorT;
      const e = wi < chunk.length - 1 ? Math.min(cEnd, s + desired[wi] * scale) : cEnd;
      wordEvents.push({ s, e, t: w.word.trim(), x: wordXs[wi], wW: textWidth(w.word.trim()) });
      cursorT = e;
    });
  });

  // Wort-Events strikt sequenziell klemmen (keine Ueberlappung der Woerter)
  let prevEnd = 0;
  for (const ev of wordEvents) {
    ev.s = Math.max(ev.s, prevEnd);
    ev.e = Math.max(ev.e, ev.s + 0.08);
    prevEnd = ev.e;
  }
  const boxH = Math.round(fontSize * 1.22);
  const boxPadX = 6;
  for (const ev of wordEvents) {
    const rx = Math.round(ev.x - boxPadX);
    const rw = Math.round(ev.wW + boxPadX * 2);
    lines.push(
      `Dialogue: 1,${formatAssTime(ev.s)},${formatAssTime(ev.e)},RefBox,,0,0,0,,{\\an7\\pos(${rx},${posY - Math.round(boxH / 2)})\\p1\\c${hl}&}m 0 0 l ${rw} 0 l ${rw} ${boxH} l 0 ${boxH}{\\p0}`
    );
    lines.push(
      `Dialogue: 2,${formatAssTime(ev.s)},${formatAssTime(ev.e)},RefWord,,0,0,0,,{\\an7\\pos(${Math.round(ev.x)},${posY - Math.round(fontSize * 0.62)})}${ev.t}`
    );
  }

  return header + lines.join('\n') + '\n';
}

/**
 * Zeit in ASS-Format (H:MM:SS.cc)
 * @param {number} seconds
 */
function formatAssTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const cs = Math.round((seconds % 1) * 100);
  return `${String(h).padStart(1, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// DB: Untertitel zu einem Clip speichern
// ---------------------------------------------------------------------------
export async function storeSubtitles(env, clipId, cards, language = 'de') {
  if (!cards.length) return 0;
  // Karten als JSON in clip_subtitles speichern (R2 für große Dateien später)
  const contentRef = `subtitles/clip_${clipId}.json`;
  await run(env,
    `INSERT INTO clip_subtitles (clip_id, language, format, content_ref, style, created_at)
     VALUES (?, ?, 'json', ?, ?, datetime('now'))
     ON CONFLICT(clip_id) DO UPDATE SET
       language = excluded.language,
       content_ref = excluded.content_ref,
       style = excluded.style`,
    [clipId, language, contentRef, c.style || 'word_pop']
  );
  return cards.length;
}
