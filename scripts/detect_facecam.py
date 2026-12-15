#!/usr/bin/env python3
"""
Facecam-Erkennung fuer Split-Clips: findet das Gesichts-Rechteck in mehreren
Frames (Haar-Kaskade) und leitet daraus die Facecam-Region ab.

Usage: python scripts/detect_facecam.py <video.mp4>
Output (JSON auf stdout): {"face": [x, y, w, h], "face_h": 634}
face = Region in der 1920x1080-Quelle, face_h = Hoehe des Facecam-Strips im 1080x1920-Ziel.
"""
import json
import statistics
import sys

import cv2


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: detect_facecam.py <video.mp4>", file=sys.stderr)
        return 2
    path = sys.argv[1]
    cap = cv2.VideoCapture(path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    W = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) or 1920
    H = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) or 1080
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    cascade_profile = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_profileface.xml")

    boxes = []
    for frac in (0.15, 0.35, 0.55, 0.75, 0.9):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(total * frac))
        ok, frame = cap.read()
        if not ok:
            continue
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        faces = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(60, 60))
        if len(faces) == 0:
            faces = cascade_profile.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(60, 60))
        best = None
        for (x, y, w, h) in faces:
            cx, cy = x + w / 2, y + h / 2
            if cy > H * 0.65:  # nur obere Bildhaelfte (Facecam-Positionen)
                continue
            if w * h < W * H * 0.008:
                continue
            if best is None or w * h > best[2] * best[3]:
                best = (int(x), int(y), int(w), int(h))
        if best:
            boxes.append(best)
    cap.release()

    if not boxes:
        print(json.dumps({"face": None, "face_h": 634}), file=sys.stderr)
        return 1

    fx = statistics.median(b[0] for b in boxes)
    fy = statistics.median(b[1] for b in boxes)
    fw = statistics.median(b[2] for b in boxes)
    fh = statistics.median(b[3] for b in boxes)

    # Gesichts-Rechteck zur Facecam-Region aufweiten (Kopf+Headset+Umgebung)
    rx = int(fx - fw * 0.45)
    rw = int(fw * 1.9)
    ry = int(fy - fh * 0.35)
    rh = int(fh * 1.45)
    # An Bildraender andocken, wenn die Region fast dort ist (typische Overlay-Ecken)
    if rx < 60:
        rx = 0
    if ry < 60:
        ry = 0
    if rx + rw > W - 60:
        rw = W - rx
    if ry + rh > H - 60:
        rh = H - ry
    rx = max(0, rx)
    ry = max(0, ry)
    rw = min(rw, W - rx)
    rh = min(rh, H - ry)

    face_h = int(max(480, min(800, round(1080 * rh / max(1, rw)))))
    print(json.dumps({"face": [rx, ry, rw, rh], "face_h": face_h}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
