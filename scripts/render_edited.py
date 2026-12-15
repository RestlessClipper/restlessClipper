#!/usr/bin/env python3
"""
Rendert einen editierten Clip: Split-Layout (Facecam oben, Spiel unten) +
PNG-Caption-Overlays (aus make_caption_pngs.py) + Loudnorm-Audio.

Env:
  SOURCE_VIDEO   Quell-MP4 (16:9)
  OUT_VIDEO      Ziel-MP4 (Default ./out_edited.mp4)
  CAPTION_DIR    Ordner mit PNGs + manifest.json (Default ./caption_pngs)
  OFFSET_SEC     Sekunden vom Anfang abschneiden (Default 0)
  FACE_CROP      "w:h:x:y" Facecam-Ausschnitt (Facecam-Strip oben)
  SCREEN_CROP    "w:h:x:y" Spiel-Ausschnitt (unten)
  FACE_H         Hoehe des Facecam-Strips im Zielbild (Default 634)
"""
import json
import os
import subprocess
import sys
from pathlib import Path

SOURCE = os.environ["SOURCE_VIDEO"]
OUT = os.environ.get("OUT_VIDEO", "out_edited.mp4")
CAP_DIR = Path(os.environ.get("CAPTION_DIR", "caption_pngs"))
OFFSET = float(os.environ.get("OFFSET_SEC", "0"))
FACE_CROP = os.environ.get("FACE_CROP", "416:245:1452:30")
SCREEN_CROP = os.environ.get("SCREEN_CROP", "907:1080:490:0")
FACE_H = int(os.environ.get("FACE_H", "634"))
SCREEN_H = 1920 - FACE_H

manifest = json.loads((CAP_DIR / "manifest.json").read_text(encoding="utf-8"))

# Dauer des getrimmten Videos (fuer Fade-out)
probe = subprocess.run(
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", SOURCE],
    capture_output=True, text=True, check=True,
)
duration = float(probe.stdout.strip()) - OFFSET
fade_out = max(0.0, duration - 0.4)

cmd = ["ffmpeg", "-y", "-ss", str(OFFSET), "-i", SOURCE]
for entry in manifest:
    cmd += ["-loop", "1", "-framerate", "30", "-i", str(CAP_DIR / entry["png"])]

LAYOUT = os.environ.get("LAYOUT", "split")  # split | cover | letterbox
fade_v = f"fps=30,fade=t=in:st=0:d=0.3,fade=t=out:st={fade_out:.2f}:d=0.4"
if LAYOUT == "cover":
    # Facecam-Fullscreen: 9:16-Ausschnitt um COVER_CX (Gesichtsmitte); COVER_W/H/X/Y optional fix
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
elif LAYOUT == "split_bottom":
    # Gespiegeltes Split: Spiel oben, Facecam-Strip unten
    fw, fh, fx, fy = FACE_CROP.split(":")
    sw, sh, sx, sy = SCREEN_CROP.split(":")
    graph = (
        f"[0:v]split=2[fa][ga];"
        f"[fa]crop={fw}:{fh}:{fx}:{fy},scale=1080:{FACE_H}:flags=lanczos[bot];"
        f"[ga]crop={sw}:{sh}:{sx}:{sy},scale=1080:{SCREEN_H}:flags=lanczos[top];"
        f"[top][bot]vstack=inputs=2,{fade_v}[v0]"
    )
else:
    fw, fh, fx, fy = FACE_CROP.split(":")
    sw, sh, sx, sy = SCREEN_CROP.split(":")
    graph = (
        f"[0:v]split=2[fa][ga];"
        f"[fa]crop={fw}:{fh}:{fx}:{fy},scale=1080:{FACE_H}:flags=lanczos[top];"
        f"[ga]crop={sw}:{sh}:{sx}:{sy},scale=1080:{SCREEN_H}:flags=lanczos[bot];"
        f"[top][bot]vstack=inputs=2,{fade_v}[v0]"
    )
cur = "v0"
for i, entry in enumerate(manifest, start=1):
    nxt = f"ov{i}"
    end = entry["end"]
    enable = f"between(t,{entry['start']:.3f},{end:.3f})" if end < 9000 else "1"
    graph += f";[{cur}][{i}:v]overlay=0:0:enable='{enable}'[{nxt}]"
    cur = nxt
graph += f";[0:a]loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:st=0:d=0.3,afade=t=out:st={fade_out:.2f}:d=0.4[a]"

cmd += [
    "-filter_complex", graph,
    "-map", f"[{cur}]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
    "-shortest", OUT,
]
print(" ".join(cmd[:12]), "...")
res = subprocess.run(cmd, capture_output=True, text=True)
if res.returncode != 0:
    print(res.stderr[-3000:])
    sys.exit(1)
print(f"OK -> {OUT} ({duration:.1f}s getrimmt)")
