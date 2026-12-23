#!/usr/bin/env python3
"""
Visuelle Clip-Klassifikation (kostenloser Vision-Check mit Fallback).

Zweck: Ergaenzt die Kategorie-Heuristik von pickLayout() (worker/src/lib/layout.js).
Ein Clip mit layout='split' kann real ein Fullscreen-/IRL-Clip sein (z.B.
Kategorie "Special Events"). Dieses Skript schaut auf einen Frame und ordnet ein:

  split    = Videospiel-Bildschirm UND kleines Webcam-Fenster (Facecam) eingeblendet
  facecam  = reale Person/Geschehen fuellt das Bild (IRL, Vlog, Interview), kein Spiel
  gameplay = nur Spiel, KEIN separates Webcam-Fenster
  unknown  = keine Entscheidung (alle freien Modelle nicht erreichbar)

Es werden ausschliesslich kostenlose OpenRouter-Modelle benutzt. Bei Rate-Limit
oder Ausfall wird das naechste Modell versucht; scheitern alle, kommt 'unknown'
zurueck (die Pipeline faellt dann auf den deterministischen Check zurueck).

Usage: python classify_clip.py <video.mp4>
Output (JSON auf stdout): {"kind": "...", "model": "...", "raw": "..."}
"""
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import time

MODELS = [
    "google/gemma-4-31b-it:free",
    "google/gemma-4-26b-a4b-it:free",
    "nvidia/nemotron-3.5-super-vl:free",
]

PROMPT = (
    "Das ist ein Screenshot aus einem Stream-Video. Antworte mit GENAU EINEM Wort:\n"
    "- split    = Videospiel-Bildschirm sichtbar UND zusaetzlich ein kleines Webcam-Fenster (Facecam) eingeblendet\n"
    "- facecam  = eine reale Person / reales Geschehen fuellt das ganze Bild (IRL, Vlog, Interview), KEIN Spielbildschirm\n"
    "- gameplay = nur ein Videospiel zu sehen, KEIN separates Webcam-Fenster\n"
    "Antwort:"
)


def _api_key():
    # Key ausschliesslich aus der Umgebungsvariable (GitHub Secret / Env).
    # Keine Secrets im Code oder in Dateien lesen.
    return os.environ.get("OPENROUTER_API_KEY", "")


def extract_frames(video, tmpdir):
    """Zieht 2 Frames (30%, 65%) und skaliert sie auf max. 768px Breite, JPEG."""
    from PIL import Image
    try:
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", video],
            capture_output=True, text=True, timeout=60,
        )
        duration = float(probe.stdout.strip())
    except Exception:
        duration = 60.0
    b64_frames = []
    for frac in (0.30, 0.65):
        out = os.path.join(tmpdir, f"cls_{int(frac*100)}.png")
        subprocess.run(
            ["ffmpeg", "-y", "-ss", str(max(0, duration * frac - 0.1)), "-i", video,
             "-frames:v", "1", out],
            capture_output=True, timeout=60,
        )
        if not os.path.exists(out):
            continue
        img = Image.open(out).convert("RGB")
        w, h = img.size
        if w > 768:
            img = img.resize((768, int(h * 768 / w)))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=70)
        b64_frames.append(base64.b64encode(buf.getvalue()).decode())
    return b64_frames


def _call(model, b64, key, timeout=25):
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": PROMPT},
            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
        ]}],
        "max_tokens": 12,
        "temperature": 0,
    }
    res = subprocess.run(
        ["curl", "-s", "--max-time", str(timeout), "-X", "POST",
         "https://openrouter.ai/api/v1/chat/completions",
         "-H", f"Authorization: Bearer {key}",
         "-H", "Content-Type: application/json",
         "--data-binary", "@-"],
        input=json.dumps(payload), capture_output=True, text=True, timeout=timeout + 10,
    )
    try:
        d = json.loads(res.stdout)
    except Exception:
        return None, f"parse-fail: {res.stdout[:120]}"
    if isinstance(d, dict) and d.get("error"):
        return None, str(d["error"])[:160]
    msg = (d.get("choices") or [{}])[0].get("message", {}) if isinstance(d, dict) else {}
    content = (msg.get("content") or "").strip()
    return content, ""


def parse_kind(text):
    t = (text or "").lower()
    # Erstes passendes Schluesselwort gewinnt
    for kw in ("split", "facecam", "gameplay"):
        if kw in t:
            return kw
    return "unknown"


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"kind": "unknown", "model": None, "raw": "no video arg"}))
        return 0
    video = sys.argv[1]
    key = _api_key()
    if not key:
        print(json.dumps({"kind": "unknown", "model": None, "raw": "no api key"}))
        return 0

    tmpdir = tempfile.mkdtemp(prefix="clsclip_")
    try:
        frames = extract_frames(video, tmpdir)
    except Exception as e:
        print(json.dumps({"kind": "unknown", "model": None, "raw": f"frame error: {e}"}))
        return 0
    if not frames:
        print(json.dumps({"kind": "unknown", "model": None, "raw": "no frames"}))
        return 0

    last_err = ""
    for model in MODELS:
        for b64 in frames:
            content, err = _call(model, b64, key)
            if content:
                kind = parse_kind(content)
                if kind != "unknown":
                    print(json.dumps({"kind": kind, "model": model,
                                      "raw": content[:80]}, ensure_ascii=False))
                    return 0
                last_err = f"unparsed: {content[:80]}"
            else:
                last_err = err
        time.sleep(2)

    print(json.dumps({"kind": "unknown", "model": None, "raw": last_err[:160]},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
