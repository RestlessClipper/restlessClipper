#!/usr/bin/env python3
"""
Dynamische Facecam-Fenster-Erkennung pro Clip (ohne Gesicht/Haut-Erkennung).

Findet in mehreren Frames ein rechteckiges Webcam-Fenster (PiP) in einer Ecke:
  - beide inneren Kanten (senkrecht + waagerecht) muessen gerade und lang sein
  - Groesse plausibel (16:9 / 4:3, nicht das ganze Bild, in einer Ecke)
  - ueber mehrere Frames stabil (Median)

Weil Position und Groesse der Facecam von Clip zu Clip variieren, wird die Box
pro Clip bestimmt und nicht aus einer statischen Config uebernommen.

Usage: python detect_facecam_box.py <video.mp4>
Output (JSON stdout): {"face":[x,y,w,h], "face_h":N, "corner":"TR", "conf":0..1}
face/face_h in 1920x1080-Quellkoordinaten bzw. Ziel-Strip-Hoehe (wie detect_facecam.py).
"""
import json
import statistics
import subprocess
import sys
import tempfile
import os

import numpy as np
from PIL import Image


def _frames(video, tmpdir, n=4):
    try:
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", video],
            capture_output=True, timeout=60,
        )
        duration = float(probe.stdout.decode("utf-8").strip())
    except Exception:
        duration = 60.0
    out = []
    for i in range(n):
        frac = 0.12 + 0.72 * i / max(1, n - 1)
        p = os.path.join(tmpdir, f"fc_{i}.png")
        subprocess.run(
            ["ffmpeg", "-y", "-ss", str(max(0, duration * frac - 0.1)), "-i", video,
             "-frames:v", "1", p],
            capture_output=True, timeout=60,
        )
        if os.path.exists(p):
            out.append(p)
    return out


def _best_rect(g):
    """Findet pro Ecke das beste Rechteck. Rueckgabe dict corner->(score, box, ev, eh)."""
    h, w = g.shape
    gx = np.abs(np.diff(g, axis=1))
    gy = np.abs(np.diff(g, axis=0))

    def edge_v(x, y0, y1):
        x = int(min(max(x, 0), w - 2))
        v = gx[max(0, y0):min(h, y1), x]
        if len(v) == 0:
            return 0.0, 0.0
        v = np.sort(v)
        return float(v[int(len(v) * 0.4):].mean()), float((v > 8).mean())

    def edge_h(y, x0, x1):
        y = int(min(max(y, 0), h - 2))
        v = gy[y, max(0, x0):min(w, x1)]
        if len(v) == 0:
            return 0.0, 0.0
        v = np.sort(v)
        return float(v[int(len(v) * 0.4):].mean()), float((v > 8).mean())

    corners = {"TL": (0, 0, 1, 1), "TR": (w, 0, -1, 1), "BL": (0, h, 1, -1), "BR": (w, h, -1, -1)}
    best = {}
    for cname, (bx, by, sx, sy) in corners.items():
        b = None
        for bf in np.linspace(0.16, 0.50, 15):
            for bhf in np.linspace(0.14, 0.55, 17):
                bw = int(bf * w); bh = int(bhf * h)
                if sx > 0: x0, x1 = 0, bw
                else: x0, x1 = w - bw, w
                if sy > 0: y0, y1 = 0, bh
                else: y0, y1 = h - bh, h
                xv = x1 if sx > 0 else x0
                yh = y1 if sy > 0 else y0
                ev, covv = edge_v(xv, y0, y1)
                eh, covh = edge_h(yh, x0, x1)
                cov = min(covv, covh)
                # Punkte: beide Kanten stark, Abdeckung hoch, passende Groesse
                score = min(ev, eh) + 6.0 * cov
                ratio = (bw / max(1, bh))
                if not (0.8 <= ratio <= 2.2):
                    score -= 10
                if b is None or score > b[0]:
                    b = (score, (x0, y0, x1, y1), ev, eh, cov)
        best[cname] = b
    return best, w, h


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"face": None, "error": "no video arg"}))
        return 0
    video = sys.argv[1]
    tmpdir = tempfile.mkdtemp(prefix="fcbox_")
    try:
        frames = _frames(video, tmpdir)
        if not frames:
            print(json.dumps({"face": None, "error": "no frames"}))
            return 0
        # Pro Frame: beste Ecke bestimmen
        votes = {}
        boxes_by_corner = {}
        W = H = None
        for p in frames:
            img = Image.open(p).convert("RGB")
            iw, ih = img.size
            sc = 640.0 / iw
            small = img.resize((640, int(ih * sc)))
            g = np.asarray(small, dtype=np.float32).mean(axis=2)
            best, w, h = _best_rect(g)
            # Ecke mit hoechstem Score
            cname = max(best, key=lambda c: best[c][0])
            score, box, ev, eh, cov = best[cname]
            # nur zaehlen, wenn plausibel
            if min(ev, eh) >= 14 and cov >= 0.40:
                votes[cname] = votes.get(cname, 0) + 1
                # box liegt im herunterskalierten Raster (w x h), nicht in iw x ih
                boxes_by_corner.setdefault(cname, []).append((box, w, h))
            W, H = iw, ih

        if not votes:
            print(json.dumps({"face": None, "error": "kein plausibles Fenster"}))
            return 0
        corner = max(votes, key=votes.get)
        lst = boxes_by_corner[corner]
        # Median der Boxen (auf 1920x1080 normalisieren)
        xs0, ys0, xs1, ys1 = [], [], [], []
        for (bx, iw, ih) in lst:
            fx, fy, fx1, fy1 = bx
            xs0.append(fx * 1920 / iw); ys0.append(fy * 1080 / ih)
            xs1.append(fx1 * 1920 / iw); ys1.append(fy1 * 1080 / ih)
        x0 = int(statistics.median(xs0)); y0 = int(statistics.median(ys0))
        x1 = int(statistics.median(xs1)); y1 = int(statistics.median(ys1))
        rw = x1 - x0; rh = y1 - y0
        if rw <= 0 or rh <= 0:
            print(json.dumps({"face": None, "error": "degenerierte Box"}))
            return 0
        face_h = int(max(480, min(800, round(1080 * rh / max(1, rw)))))
        conf = min(1.0, votes.get(corner, 0) / max(1, len(lst)))
        print(json.dumps({"face": [x0, y0, rw, rh], "face_h": face_h,
                          "corner": corner, "conf": round(conf, 2)}))
        return 0
    finally:
        import shutil
        shutil.rmtree(tmpdir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
