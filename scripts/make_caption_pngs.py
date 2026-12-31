#!/usr/bin/env python3
"""
Caption-Overlays als PNGs (Referenz-Optik): Karaoke-Fragmente mit farbiger
Hintergrund-Box hinter dem aktuellen Wort, plus Headline-Box (Zusammenfassung).

Gibt pro Wort-Schritt ein transparentes 1080x1920-PNG aus und ein Manifest
(PNG, Start, Ende) fuer die ffmpeg-overlay-Kette. Schrift: Montserrat ExtraBold
(Repo fonts/), gemessen wird mit PIL - Ausrichtung ist damit pixelgenau.

Env:
  TRANSCRIPT   Whisper-JSON mit word_timestamps (Pflicht)
  OUT_DIR      Zielordner fuer PNGs + manifest.json (Default ./caption_pngs)
  FONT         TTF-Pfad (Default ../fonts/Montserrat-ExtraBold.ttf relativ zum Skript)
  OFFSET_SEC   Sekunden vom Anfang abschneiden (schwarzes Intro), Default 0
  HEADLINE     Zusammenfassungs-Text fuer die Box (\\n = Zeilenumbruch), optional
  FONT_SIZE    Caption-Groesse, Default 48
  HEADLINE_SIZE Default 54
  SKIP_CAPTIONS 1 = keine Wort-Captions rendern (nur Headline); fuer Quellen,
                die bereits eingebrannte Untertitel haben (keine Doppel-Captions)
"""
import json
import re
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1920
OUT_DIR = Path(os.environ.get("OUT_DIR", "caption_pngs"))
OFFSET = float(os.environ.get("OFFSET_SEC", "0"))
FONT_SIZE = int(os.environ.get("FONT_SIZE", "48"))
HEADLINE_SIZE = int(os.environ.get("HEADLINE_SIZE", "54"))
HEADLINE = os.environ.get("HEADLINE", "")
# Emoji raus (Montserrat kann sie nicht rendern -> sonst Tofu-Kaestchen)
# Strippt: Emoji-Blocks (U+1F000-1FAFF, U+2600-27BF), Flags (Regional Indicator),
# ZWJ (U+200D), Variationsselector (U+FE0E/U+FE0F), Combining Keycap (U+20E3)
HEADLINE = re.sub(r"[\U0001F000-\U0001FAFF\u2600-\u27BF\U0001F1E6-\U0001F1FF\u200D\uFE0F\uFE0E\u20E3]", "", HEADLINE).strip()
FONT_PATH = os.environ.get(
    "FONT", str(Path(__file__).resolve().parent.parent / "fonts" / "Montserrat-ExtraBold.ttf")
)

font = ImageFont.truetype(FONT_PATH, FONT_SIZE)
headline_font = ImageFont.truetype(FONT_PATH, HEADLINE_SIZE)
ascent, descent = font.getmetrics()
line_h = ascent + descent
PURPLE = (168, 85, 247, 255)
WHITE = (255, 255, 255, 255)
BLACK = (0, 0, 0, 255)

with open(os.environ["TRANSCRIPT"], encoding="utf-8") as f:
    data = json.load(f)

words = []
for seg in data.get("segments", []):
    # Musik/Nebengeraeusch-Segmente skippen (falls vom Transkript noch nicht gefiltert)
    if float(seg.get("no_speech_prob", 0.0) or 0.0) > 0.5:
        continue
    for w in seg.get("words", []):
        # Unsichere Woerter (oft Halluzination bei Musik) skippen; Default 1.0 = behalten
        if float(w.get("probability", 1.0) or 0.0) < 0.4:
            continue
        text = w["word"].strip()
        start, end = float(w["start"]) - OFFSET, float(w["end"]) - OFFSET
        if text and end > 0:
            words.append({"start": max(0.0, start), "end": end, "word": text})

SKIP_CAPTIONS = os.environ.get("SKIP_CAPTIONS", "0") == "1"

# Fragmente wie in den Referenzen: kurze Zeilen (~max. 620px), Bruch bei Pause oder Ueberlaenge
measurer0 = ImageDraw.Draw(Image.new("RGBA", (8, 8)))
space_w0 = measurer0.textlength(" ", font=font)
chunks = []
if not SKIP_CAPTIONS:
    for w in words:
        cur = chunks[-1] if chunks else None
        gap = w["start"] - cur[-1]["end"] if cur else 0
        dur = w["start"] - cur[0]["start"] if cur else 0
        width_next = 0
        if cur:
            width_next = sum(measurer0.textlength(x["word"], font=font) for x in cur) \
                + space_w0 * len(cur) + measurer0.textlength(w["word"], font=font)
        if not cur or len(cur) >= 6 or gap > 0.35 or (len(cur) >= 4 and gap > 0.05) or dur > 2.2 or width_next > 620:
            chunks.append([w])
        else:
            cur.append(w)

OUT_DIR.mkdir(parents=True, exist_ok=True)
manifest = []
cap_center_y = int(os.environ.get("CAP_Y", "545"))  # direkt ueber der Headline-Box an der Naht
top_y = cap_center_y - line_h // 2

measurer = ImageDraw.Draw(Image.new("RGBA", (8, 8)))
space_w = measurer.textlength(" ", font=font)

for chunk in chunks:
    texts = [w["word"] for w in chunk]
    # Schrift pro Fragment auf 960px einpassen (einzeilig wie in den Referenzen)
    cfont, csize = font, FONT_SIZE
    cascent, cdescent = cfont.getmetrics()
    while csize > 36:
        tw = sum(measurer.textlength(t, font=cfont) for t in texts) + measurer.textlength(" ", font=cfont) * (len(texts) - 1)
        if tw <= 960:
            break
        csize -= 4
        cfont = ImageFont.truetype(FONT_PATH, csize)
        cascent, cdescent = cfont.getmetrics()
    cline_h = cascent + cdescent
    ctop_y = cap_center_y - cline_h // 2
    cspace_w = measurer.textlength(" ", font=cfont)
    widths = [measurer.textlength(t, font=cfont) for t in texts]
    total_w = sum(widths) + cspace_w * (len(texts) - 1)
    x_start = (W - total_w) / 2
    xs = []
    x = x_start
    for wd in widths:
        xs.append(x)
        x += wd + cspace_w
    c_start = chunk[0]["start"]
    speech_end = chunk[-1]["end"]
    idx = chunks.index(chunk)
    next_chunk = chunks[idx + 1] if idx + 1 < len(chunks) else None
    hard_end = (next_chunk[0]["start"] - 0.08) if next_chunk else speech_end + 0.3
    c_end = min(max(speech_end + 0.25, c_start + 1.2), hard_end) if next_chunk else speech_end + 0.3

    for wi, w in enumerate(chunk):
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        # Hintergrund-Box hinter dem aktuellen Wort (abgerundet wie Referenz)
        bx0 = xs[wi] - 10
        bx1 = xs[wi] + widths[wi] + 10
        by0 = ctop_y - 6
        by1 = ctop_y + cline_h + 6
        d.rounded_rectangle([bx0, by0, bx1, by1], radius=14, fill=PURPLE)
        # Gesamte Zeile darueber (weiss, schwarzer Outline); aktuelles Wort gleich mitzeichnen
        for j, t in enumerate(texts):
            d.text((xs[j], ctop_y), t, font=cfont, fill=WHITE, stroke_width=6, stroke_fill=BLACK)
        start = w["start"]
        end = chunk[wi + 1]["start"] - 0.02 if wi < len(chunk) - 1 else c_end
        end = max(end, start + 0.08)
        name = f"step_{len(manifest):03d}.png"
        img.save(OUT_DIR / name)
        manifest.append({"png": name, "start": round(start, 3), "end": round(end, 3)})

# Headline-Box: Zusammenfassung, weisser abgerundeter Kasten, schwarzer Text
if HEADLINE:
    lines = HEADLINE.replace("\\n", "\n").split("\n")
    line_ws = [measurer.textlength(t, font=headline_font) for t in lines]
    box_w = max(line_ws) + 48
    box_h = len(lines) * (HEADLINE_SIZE + 14) + 32
    cx, cy = W // 2, int(os.environ.get("HEADLINE_Y", "665"))
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([cx - box_w // 2, cy - box_h // 2, cx + box_w // 2, cy + box_h // 2],
                          radius=18, fill=(255, 255, 255, 255))
    y = cy - box_h // 2 + 16
    for t, lw in zip(lines, line_ws):
        d.text((cx - lw / 2, y), t, font=headline_font, fill=BLACK)
        y += HEADLINE_SIZE + 14
    img.save(OUT_DIR / "headline.png")
    manifest.append({"png": "headline.png", "start": 0.0, "end": 9999.0, "headline": True})

with open(OUT_DIR / "manifest.json", "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=1)
print(f"OK {len(manifest)} Overlays -> {OUT_DIR} (Headline: {'ja' if HEADLINE else 'nein'})")
