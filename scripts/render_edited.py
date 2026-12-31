#!/usr/bin/env python3
"""
Rendert einen editierten Clip: Split-Layout (Facecam unten / oben) +
PNG-Caption-Overlays (einmalig als ffconcat-Timeline überlagert) +
Loudnorm-Audio.

Env:
  SOURCE_VIDEO   Quell-MP4 (16:9)
  OUT_VIDEO      Ziel-MP4 (Default ./out_edited.mp4)
  CAPTION_DIR    Ordner mit PNGs + manifest.json (Default ./caption_pngs)
  OFFSET_SEC     Sekunden vom Anfang abschneiden (Default 0)
  FACE_CROP      "w:h:x:y" Facecam-Ausschnitt
  SCREEN_CROP    "w:h:x:y" Spiel-Ausschnitt
  FACE_H         Hoehe des Facecam-Strips im Zielbild (Default 634)
  LAYOUT         split | split_bottom | cover | letterbox (Default split)
"""
import json
import os
import subprocess
import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
from pathlib import Path

SOURCE = os.environ["SOURCE_VIDEO"]
OUT = os.environ.get("OUT_VIDEO", "out_edited.mp4")
CAP_DIR = Path(os.environ.get("CAPTION_DIR", "caption_pngs"))
OFFSET = float(os.environ.get("OFFSET_SEC", "0"))
FACE_CROP = os.environ.get("FACE_CROP", "416:245:1452:30")
SCREEN_CROP = os.environ.get("SCREEN_CROP", "907:1080:490:0")
FACE_H = int(os.environ.get("FACE_H", "634") or 634)
SCREEN_H = 1920 - FACE_H
LAYOUT = os.environ.get("LAYOUT", "split")  # split | split_bottom | cover | letterbox

manifest = json.loads((CAP_DIR / "manifest.json").read_text(encoding="utf-8"))

# Dauer des getrimmten Videos (fuer Fade-out und ffconcat-Liste)
probe = subprocess.run(
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", SOURCE],
    capture_output=True, encoding="utf-8", errors="replace", check=True,
)
duration = float(probe.stdout.strip()) - OFFSET
fade_out = max(0.0, duration - 0.4)

# --- ffconcat-Timeline der Caption-PNGs statt 89+ Overlay-Stufen ---
# Damit laeuft jedes Frame durch EIN Overlay statt durch N sequenzielle.
# Lücken zwischen Captions werden mit transparentem Blank-PNG gefüllt.
from PIL import Image
blank_path = CAP_DIR / "blank.png"
if not blank_path.exists():
    Image.new("RGBA", (1080, 1920), (0, 0, 0, 0)).save(blank_path)

# Headline-Eintrag ist KEIN Caption-Fragment (eigener Overlay oben drauf),
# sonst beginnt die ffconcat-Timeline mit 30s headline.png und alle Captions verschieben sich.
entries = [e for e in sorted(manifest, key=lambda e: float(e["start"]))
           if not e.get("headline") and e.get("png") != "headline.png"]
has_captions = len(entries) > 0
list_path = CAP_DIR / "captions.ffconcat"
if has_captions:
    lines = ["ffconcat version 1.0"]
    t = 0.0
    for e in entries:
        start = float(e["start"])
        end = float(e["end"])
        if end >= 9000:  # Headline: bis video-Ende
            end = duration
        if start > t + 0.01:
            lines.append(f"file '{blank_path.name}'")
            lines.append(f"duration {start - t:.3f}")
        if start < duration:
            d = max(0.04, min(end, duration) - start)
            lines.append(f"file '{e['png']}'")
            lines.append(f"duration {d:.3f}")
            t = min(end, duration)
    if t < duration - 0.01:
        lines.append(f"file '{blank_path.name}'")
        lines.append(f"duration {duration - t:.3f}")
    # Concat-Quirk: letzte Datei nochmal auflisten (ihre duration wird sonst ignoriert)
    lines.append(f"file '{entries[-1]['png']}'")
    list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

headline_png = CAP_DIR / "headline.png"

# --- ffmpeg Kommando ---
# Ohne Caption-Eintraege (z.B. Quelle hat schon Untertitel) wird die
# Caption-Ebene komplett weggelassen; Input-Indizes haengen davon ab.
cmd = ["ffmpeg", "-y", "-ss", str(OFFSET), "-i", SOURCE]
next_in = 1
cap_in = None
if has_captions:
    cmd += ["-f", "concat", "-safe", "0", "-i", str(list_path)]
    cap_in = next_in
    next_in += 1
head_in = None
if headline_png.exists():
    cmd += ["-i", str(headline_png)]
    head_in = next_in
    next_in += 1

fade_v = f"fps=30,fade=t=in:st=0:d=0.3,fade=t=out:st={fade_out:.2f}:d=0.4"

if LAYOUT == "cover":
    cx = int(os.environ.get("COVER_CX", "960"))
    cw = int(os.environ.get("COVER_W", "608"))
    ch = int(os.environ.get("COVER_H", "1080"))
    x0 = int(os.environ.get("COVER_X", str(max(0, min(1920 - cw, cx - cw // 2)))))
    y0 = int(os.environ.get("COVER_Y", "0"))
    graph = f"[0:v]crop={cw}:{ch}:{x0}:{y0},scale=1080:1920:flags=lanczos,{fade_v}[v0]"
elif LAYOUT == "letterbox":
    graph = (
        f"[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,"
        f"pad=1080:1920:(ow-iw)/2:(oh-ih)/2,{fade_v}[v0]"
    )
elif LAYOUT == "fullscreen":
    graph = (
        f"[0:v]split=2[bgsrc][fgsrc];"
        f"[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=30[bg];"
        f"[fgsrc]scale=1080:-2[fg];"
        f"[bg][fg]overlay=(W-w)/2:(H-h)/2,{fade_v}[v0]"
    )
else:
    fw, fh, fx, fy = FACE_CROP.split(":")
    sw, sh, sx, sy = SCREEN_CROP.split(":")
    if LAYOUT == "split_bottom":
        graph = (
            f"[0:v]split=2[fa][ga];"
            f"[fa]crop={fw}:{fh}:{fx}:{fy},scale=1080:{FACE_H}:flags=lanczos[bot];"
            f"[ga]crop={sw}:{sh}:{sx}:{sy},scale=1080:{SCREEN_H}:flags=lanczos[top];"
            f"[top][bot]vstack=inputs=2,{fade_v}[v0]"
        )
    else:
        graph = (
            f"[0:v]split=2[fa][ga];"
            f"[fa]crop={fw}:{fh}:{fx}:{fy},scale=1080:{FACE_H}:flags=lanczos[top];"
            f"[ga]crop={sw}:{sh}:{sx}:{sy},scale=1080:{SCREEN_H}:flags=lanczos[bot];"
            f"[top][bot]vstack=inputs=2,{fade_v}[v0]"
        )

# Eine einzige Caption-Ebene (concat-Timeline) ueber das Split-Layout legen
cur = "v0"
if cap_in is not None:
    graph += f";[{cap_in}:v]fps=30,format=rgba[capstream];[{cur}][capstream]overlay=0:0[vg]"
    cur = "vg"
# Headline-Box obenauf (immer sichtbar, entspricht Original mit enable='between(t,0,9999)')
if head_in is not None:
    graph += f";[{cur}][{head_in}:v]overlay=0:0[vg]"
    cur = "vg"

graph += f";[0:a]loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:st=0:d=0.3,afade=t=out:st={fade_out:.2f}:d=0.4[a]"

cmd += [
    "-filter_complex", graph,
    "-map", f"[{cur}]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
    "-shortest", OUT,
]
print(" ".join(cmd[:12]), "...")
res = subprocess.run(cmd, capture_output=True, encoding="utf-8", errors="replace")
if res.returncode != 0:
    print(res.stderr[-3000:])
    sys.exit(1)
print(f"OK -> {OUT} ({duration:.1f}s getrimmt)")
