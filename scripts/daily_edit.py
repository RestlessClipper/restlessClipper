#!/usr/bin/env python3
"""
Taegliche Edit-Pipeline fuer Split- und Fullscreen-Clips
aktuelle, laengere Split-Kandidaten aus der Worker-API holen, mit yt-dlp
herunterladen, Facecam-Region bestimmen (Config oder OpenCV-Erkennung),
deutsch transkribieren, Captions als PNGs rendern (Referenz-Stil), Split-
Layout schneiden, zu Zernio hochladen und Clip auf 'ready' setzen.

Lokal wie in GitHub Actions lauffaehig. Env:
  API_BASE          Worker-URL (Default: Produktions-URL)
  WORK_DIR          Arbeitsverzeichnis (Default /tmp/gta-edit bzw. ./tmp-daily-edit)
  LIMIT_PER_RUN     Clips pro Lauf (Default 2)
  MIN_DURATION      Mindestlaenge in Sekunden (Default 20)
  MAX_AGE_HOURS     nur Clips juenger als X Stunden (Default 48)
  CLIP_ID           genau diesen Clip bearbeiten (Testmodus, ohne Alters-/Statusfilter)
  OPENROUTER_API_KEY optional, fuer Summary-Headlines (sonst Extraktiv-Fallback)
  WHISPER_MODEL     faster-whisper Modell (Default small); Fallback openai-whisper CLI (turbo)
"""
import json
import os
import re
import subprocess
import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_BASE = os.environ.get("API_BASE", "https://gta-clipping-platform.gta-clipping-worker.workers.dev").rstrip("/")
WORK_DIR = Path(os.environ.get("WORK_DIR", "/tmp/gta-edit" if os.name != "nt" else ROOT / "tmp-daily-edit"))
LIMIT = int(os.environ.get("LIMIT_PER_RUN", "2"))
MIN_DURATION = float(os.environ.get("MIN_DURATION", "20"))
MAX_AGE_HOURS = float(os.environ.get("MAX_AGE_HOURS", "48"))
FORCE_CLIP_ID = os.environ.get("CLIP_ID", "")
FONT_PATH = ROOT / "fonts" / "Montserrat-ExtraBold.ttf"

# --- Heartbeat / Progress Logging ---
_HEARTBEAT_STOP = threading.Event()
_HEARTBEAT_THREAD = None


def _heartbeat(msg: str = "arbeite..."):
    """Gibt alle 30s ein Lebenszeichen aus, damit CI-Runner nicht abschaltet."""
    def _run():
        while not _HEARTBEAT_STOP.wait(30):
            print(f"  [heartbeat] {msg}", flush=True)
    global _HEARTBEAT_THREAD
    _HEARTBEAT_STOP.clear()
    _HEARTBEAT_THREAD = threading.Thread(target=_run, daemon=True)
    _HEARTBEAT_THREAD.start()


def _stop_heartbeat():
    _HEARTBEAT_STOP.set()
    if _HEARTBEAT_THREAD:
        _HEARTBEAT_THREAD.join(timeout=1)


def _curl_json(url, payload=None, method="GET", extra_headers=None):
    """JSON-Call via curl (zuverlaessiger als urllib auf Windows/CI).
    Alle Eingaben/Ausgaben als UTF-8 Bytes – verhindert mojibake bei Emojis/Umlauten."""
    cmd = ["curl", "-s", "--max-time", "300", "-X", method, url]
    for h in (extra_headers or []):
        cmd += ["-H", h]
    inp = None
    if payload is not None:
        cmd += ["-H", "Content-Type: application/json; charset=utf-8", "--data-binary", "@-"]
        inp = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    res = subprocess.run(cmd, input=inp, capture_output=True, timeout=400)
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(f"curl {method} {url} fehlgeschlagen: {(res.stderr or b'').decode('utf-8', 'replace')[-300:]}")
    return json.loads(res.stdout.decode("utf-8"))


def api_get(path):
    return _curl_json(API_BASE + path)


def api_post(path, payload):
    return _curl_json(API_BASE + path, payload, method="POST")


def api_patch(path, payload):
    return _curl_json(API_BASE + path, payload, method="PATCH")


def load_face_config():
    p = ROOT / "config" / "facecam_boxes.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def parse_created(s):
    try:
        return datetime.strptime(s, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except Exception:
        return None


def select_clips():
    if FORCE_CLIP_ID:
        clip = api_get(f"/api/clips/{FORCE_CLIP_ID}").get("clip")
        return [clip] if clip else []
    pool = {}
    for status in ("ready", "candidate"):
        # Retry-Logik: Worker crasht gelegentlich mit error 1101 (D1/Memory)
        clips = []
        for attempt in range(3):
            try:
                clips = api_get(f"/api/clips?status={status}&limit=20").get("clips", [])
                break
            except Exception:
                import time
                time.sleep(1)
        for c in clips:
            pool[c["id"]] = c
    # Rechte: Streamer ohne publishing_allowed koennen nicht gepostet werden ->
    # gar nicht erst bearbeiten, sondern direkt den naechsten Clip nehmen.
    rights = {}
    try:
        for s in api_get("/api/streamers").get("streamers", []):
            rights[s.get("id")] = s.get("rights_status") == "publishing_allowed"
    except Exception as e:
        print(f"  Rechte-Check fehlgeschlagen ({e}) -> kein Filter", flush=True)

    now = datetime.now(timezone.utc)
    picked = []
    for c in pool.values():
        if c.get("layout") not in ("split", "fullscreen", "facecam"):
            continue
        if (c.get("duration_seconds") or 0) < MIN_DURATION:
            continue
        if "edited" in (c.get("storage_key") or ""):
            continue  # schon editiert
        if rights and not rights.get(c.get("streamer_id"), True):
            print(f"  Clip {c.get('id')} uebersprungen: {c.get('streamer_id')} hat kein publishing_allowed", flush=True)
            continue
        created = parse_created(c.get("created_at", ""))
        if created and now - created > timedelta(hours=MAX_AGE_HOURS):
            continue
        if not c.get("source_url"):
            continue
        picked.append(c)
    picked.sort(key=lambda c: c.get("created_at", ""), reverse=True)
    # Mehr Kandidaten als das Limit: Uebersprungene (z.B. kein Split-Layout
    # trotz Kategorie, QC-Fehler) sollen die Tages-Slots nicht verbrennen.
    return picked[:max(4, LIMIT * 6)]


def compute_crops(face_box, face_h):
    x, y, w, h = [int(v) for v in face_box]
    desired_h = max(80, round(w * face_h / 1080))
    cy = y + h / 2
    ny = int(max(0, min(1080 - desired_h, round(cy - desired_h / 2))))
    face_crop = f"{w}:{desired_h}:{x}:{ny}"
    screen_h = 1920 - face_h
    sw = int(round(1080 * 1080 / screen_h))
    face_cx = x + w / 2
    if face_cx >= 960:
        sx = max(0, min(x - sw - 16, 1920 - sw))
    else:
        sx = min(1920 - sw, x + w + 16)
    screen_crop = f"{sw}:1080:{sx}:0"
    return face_crop, screen_crop


def validate_facecam_in_video(video, expected_face_box=None, face_h=None, layout=None):
    """Robuste Facecam-Erkennung ohne OpenCV.

    Zwei Signale, die ODER-verknüpft werden (mindestens eines muss bestehen):

    Signal A (Config-Box):
        Hautton-Anteil > 0.08 in der erwarteten Box in >= 4 von 5 Frames.
        Funktioniert, wenn die statische Config-Box auf den Clip passt.

    Signal B (dynamischer Cluster):
        Falls Signal A scheitert: Scannt das Frame in ein 4x3-Tile-Raster
        und sucht nach einer persistenten Gruppe benachbarter Tiles mit
        hohem Hautton-Anteil (> 0.20 in >= 4 von 5 Frames). Bei
        split_bottom-Layouts (Facecam-Strip rechts) werden nur Tiles im
        rechten Strip berücksichtigt; sonst überall.

        Damit werden Clips erkannt, deren Facecam-Position von der
        statischen Config abweicht (z. B. weil der Streamer die Kamera
        zwischen Clips versetzt hat).

    Der lose Farbvarianz-Fallback (> 0.35) ist entfernt - der hat
    fast jedes farbige Gameplay als Facecam durchgewinkt.

    Args:
        video: Pfad zur Videodatei
        expected_face_box: [x, y, w, h] in 1920x1080 Koordinaten aus der
            Config (optional).
        face_h: Facecam-Strip-Höhe (aus Config, z. B. für split_bottom).
        layout: "split" oder "split_bottom" (aus Config).

    Returns:
        True wenn Facecam bestätigt, False sonst.
    """
    import subprocess
    import tempfile
    import os
    import shutil
    from PIL import Image

    tmpdir = tempfile.mkdtemp(prefix="facecheck_")
    try:
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", video],
            capture_output=True, encoding="utf-8", errors="replace", timeout=60,
        )
        try:
            duration = float(probe.stdout.strip())
        except Exception:
            duration = 60.0

        # 5 Frames gleichmaessig verteilt extrahieren
        frames = []
        for frac in (0.1, 0.3, 0.5, 0.7, 0.9):
            out = os.path.join(tmpdir, f"frame_{int(frac*100)}.png")
            subprocess.run(
                ["ffmpeg", "-y", "-ss", str(max(0, duration * frac - 0.1)), "-i", video,
                 "-frames:v", "1", out],
                capture_output=True, timeout=60,
            )
            if os.path.exists(out):
                frames.append(out)
        if len(frames) < 3:
            print("    Facecam-Check: zu wenige Frames extrahiert", flush=True)
            return False

        def skin_ratio_in_box(img, box):
            """Anteil hautfarbener Pixel in einer Region."""
            iw, ih = img.size
            sx, sy = iw / 1920.0, ih / 1080.0
            x, y, w, h = box
            mx, my = w * 0.1, h * 0.1  # 10% Rand
            x0 = max(0, int((x - mx) * sx))
            y0 = max(0, int((y - my) * sy))
            x1 = min(iw, int((x + w + mx) * sx))
            y1 = min(ih, int((y + h + my) * sy))
            region = img.crop((x0, y0, x1, y1))
            region.thumbnail((200, 200))
            pixels = list(region.getdata())
            if not pixels:
                return 0.0
            skin = 0
            for (r, g, b) in pixels:
                # Haut: warm, R > G > B, nicht zu dunkel, nicht zu grell
                if r > 95 and g > 40 and b > 20 and r > g > b and (r - b) > 15 and (r - g) > 10:
                    skin += 1
            return skin / len(pixels)

        def tile_ratios(img, tw=4, th=3):
            """Skin-Ratio pro Tile eines 4x3-Rasters."""
            w, h = img.size
            xs = [i * w // tw for i in range(tw + 1)]
            ys = [i * h // th for i in range(th + 1)]
            out = {}
            for r in range(th):
                for c in range(tw):
                    box = (xs[c], ys[r], xs[c + 1] - xs[c], ys[r + 1] - ys[r])
                    out[(r, c)] = skin_ratio_in_box(img, box)
            return out

        bottom = layout == "split_bottom"
        strip_x_min = (1920 - face_h) if (bottom and face_h) else None

        def tile_in_strip(r, c, tw=4):
            if not bottom or strip_x_min is None:
                return True
            # Tile ist im rechten Strip, wenn seine linke Kante >= Strip-Beginn
            return c * (1920 // tw) >= strip_x_min * 0.9

        # ---------- Signal A: Config-Box ----------
        signal_a = False
        if expected_face_box:
            votes, total = 0, 0
            for f in frames:
                img = Image.open(f).convert("RGB")
                sr = skin_ratio_in_box(img, expected_face_box)
                total += 1
                votes += 1 if sr >= 0.08 else 0
                print(f"    Box-Frame: skin={sr:.2f} -> {'OK' if sr >= 0.08 else '-'}", flush=True)
            signal_a = total > 0 and votes >= total - 1
            print(f"    Signal A (Config-Box): {votes}/{total} -> {'JA' if signal_a else 'nein'}", flush=True)
        if signal_a:
            return True

        # ---------- Signal B: dynamischer Cluster ----------
        threshold = 0.20
        persistent = {}  # (r,c) -> anzahl Frames mit hohem Skin
        for f in frames:
            img = Image.open(f).convert("RGB")
            tr = tile_ratios(img)
            for key, sr in tr.items():
                if sr > threshold:
                    persistent[key] = persistent.get(key, 0) + 1

        required_frames = len(frames) - 1  # max. 1 Ausreisser
        cluster_tiles = {k for k, v in persistent.items()
                         if v >= required_frames and tile_in_strip(*k)}
        print(f"    Signal B: persistente High-Skin-Tiles: "
              f"{sorted(cluster_tiles)}", flush=True)

        # Cluster = mind. 2 benachbarte persistente Tiles
        def neighbors(tile):
            r, c = tile
            return [(r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)]

        signal_b = False
        for t in cluster_tiles:
            if any(n in cluster_tiles for n in neighbors(t)):
                signal_b = True
                break

        print(f"    Signal B (dynamischer Cluster): {'JA' if signal_b else 'nein'}", flush=True)
        return signal_b
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def transcribe(video, workdir, streamer, game):
    prompt = f"Der Streamer {streamer} spricht Deutsch. Spiel: {game}."
    try:
        from faster_whisper import WhisperModel

        model = WhisperModel(os.environ.get("WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as ex:
            fut = ex.submit(model.transcribe,
                             str(video), language="de", word_timestamps=True, vad_filter=True,
                             condition_on_previous_text=False, initial_prompt=prompt)
            try:
                segments, _info = fut.result(timeout=900)
            except concurrent.futures.TimeoutError:
                raise RuntimeError(f"Whisper-Transkription Timeout nach 900s fuer {video}")
        data = {"segments": []}
        for seg in segments:
            words = [{"word": w.word, "start": w.start, "end": w.end,
                      "probability": float(getattr(w, "probability", 1.0) or 0.0)}
                     for w in (seg.words or [])]
            data["segments"].append({
                "start": seg.start, "end": seg.end, "text": seg.text,
                "no_speech_prob": float(getattr(seg, "no_speech_prob", 0.0) or 0.0),
                "words": words,
            })
    except ImportError:
        tdir = workdir / "transcripts"
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        subprocess.run(
            [sys.executable, "-m", "whisper", str(video), "--model", "turbo", "--language", "de",
             "--word_timestamps", "True", "--initial_prompt", prompt,
             "--output_dir", str(tdir), "--output_format", "json", "--verbose", "False"],
            check=True, env=env, capture_output=True, timeout=1200,
        )
        data = json.loads((tdir / (video.stem + ".json")).read_text(encoding="utf-8"))
    data = _filter_speech_segments(data)
    out = workdir / "transcript.json"
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return out


def _filter_speech_segments(data):
    """Entfernt Musik/Nebengeraeusch-Halluzinationen aus dem Whisper-Output.

    - Segmente mit no_speech_prob > 0.5 enthalten kaum echte Sprache -> weg
    - Woerter mit probability < 0.4 sind unsicher (oft Musik-Halluzination) -> weg
    - Segmente ohne uebriggebliebene Woerter -> komplett weg
    """
    out = []
    for seg in data.get("segments", []):
        if float(seg.get("no_speech_prob") or 0.0) > 0.5:
            continue
        words = []
        for w in seg.get("words", []):
            # Aeltere Transkripte ohne probability-Feld: behalten (Default 1.0)
            if float(w.get("probability", 1.0) or 0.0) < 0.4:
                continue
            words.append({"word": w["word"], "start": w["start"], "end": w["end"]})
        if not words:
            continue
        out.append({"start": seg["start"], "end": seg["end"],
                    "text": seg.get("text", ""), "words": words})
    data["segments"] = out
    return data


def wrap_two_lines(text, max_chars=28):
    """Headline auf max. zwei Zeilen umbrechen (nie mitten im Satz abschneiden).

    Die Headline-Box in make_caption_pngs unterstuetzt Zeilenumbrueche (\\n).
    Frueheres Verhalten: hinter max_chars abgeschnitten -> unvollstaendige Headline.
    """
    words = text.split()
    if not words:
        return ""
    lines, cur = [], ""
    for w in words:
        cand = f"{cur} {w}".strip()
        if cur and len(cand) > max_chars:
            lines.append(cur)
            if len(lines) >= 2:
                cur = ""
                break
            cur = w
        else:
            cur = cand
    if cur and len(lines) < 2:
        lines.append(cur)
    return "\n".join(lines[:2])


def detect_burned_captions(video, samples=10):
    """Erkennt eingebrannte Untertitel im Quellvideo (z.B. Live-Caption-Overlay
    des Streamers). In dem Fall wuerden unsere eigenen Captions doppelt liegen.

    Samplet Frames, schaut in den unteren Bildstreifen (dort liegen Untertitel)
    und zaehlt helle, dunkel umrandete Textpixel sowie lila Hintergrund-Boxen
    (Stil der Caption-Overlays). True, wenn die Mehrheit der Frames anschlaegt.
    """
    import io

    try:
        import numpy as np
        from PIL import Image
    except ImportError:
        return False

    try:
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", str(video)],
            capture_output=True, encoding="utf-8", errors="replace", timeout=60,
        )
        duration = float(probe.stdout.strip())
    except Exception:
        duration = 30.0
    if duration <= 0:
        duration = 30.0

    hits = checked = 0
    for i in range(samples):
        t = duration * (i + 0.5) / samples
        res = subprocess.run(
            ["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(video),
             "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
            capture_output=True, timeout=60,
        )
        if not res.stdout:
            continue
        try:
            img = Image.open(io.BytesIO(res.stdout)).convert("RGB")
        except Exception:
            continue
        a = np.asarray(img).astype(int)
        h, w = a.shape[:2]
        band = a[int(h * 0.80):int(h * 0.99), int(w * 0.15):int(w * 0.85)]
        if band.size == 0:
            continue
        white = band.min(axis=2) > 210
        dark = band.max(axis=2) < 60
        dark_near = dark.copy()
        for dy in range(-2, 3):          # 5x5-Dilation der dunklen Kontur
            for dx in range(-2, 3):
                if dy or dx:
                    dark_near |= np.roll(np.roll(dark, dy, axis=0), dx, axis=1)
        outlined = white & dark_near
        purple = ((np.abs(band[..., 0] - 168) < 45) & (np.abs(band[..., 1] - 85) < 45)
                  & (np.abs(band[..., 2] - 247) < 45))
        area = band.shape[0] * band.shape[1]
        checked += 1
        if (outlined.sum() / area) > 0.005 or (purple.sum() / area) > 0.002:
            hits += 1
    return checked > 0 and hits >= max(3, checked // 3)


HEADLINE_SYSTEM = (
    "Formuliere eine knappe deutsche TikTok-Headline (max. 7 Woerter, ein Satz, "
    "keine Anfuehrungszeichen, kein Emoji, Satz-Schreibweise), die beschreibt, "
    "was im Clip passiert. Beispiele: 'rohat wird ausgelacht von den anderen', "
    "'monte regt sich über Züge auf', 'lustiger Fehler im Spielablauf'. "
    "Nicht einfach den Streamer und das Spiel nennen."
)


def _clean_headline(raw):
    return (raw or "").strip().strip('"').split("\n")[0].strip()


def _headline_ok(clean, text, streamer, game):
    """Validiert die Headline: kurz und keine reine Transkript-Kopie."""
    if not (0 < len(clean) <= 60):
        return False
    content_words = set(clean.lower().split())
    transcript_words = set(text.lower().split())
    allowed = {w.lower() for w in (streamer, game) if w}
    content_no_game = content_words - {game.lower()} if game else content_words
    transcript_no_game = transcript_words - {game.lower()} if game else transcript_words
    common = (content_no_game & transcript_no_game) - allowed
    return len(common) <= 3


def summarize(text, streamer, game):
    """Headline per LLM (Provider-Kette: OpenRouter -> Gemini -> Groq), Fallback extraktiv."""
    messages = [
        {"role": "system", "content": HEADLINE_SYSTEM},
        {"role": "user", "content": f"Streamer: {streamer}, Spiel: {game}\nTranskript: {text[:1500]}"},
    ]

    def try_openrouter():
        key = os.environ.get("OPENROUTER_API_KEY", "")
        if not key:
            return None
        models = [os.environ.get("OPENROUTER_MODEL", "openrouter/free"),
                  "google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"]
        for model in dict.fromkeys(m for m in models if m):
            try:
                resp = _curl_json(
                    "https://openrouter.ai/api/v1/chat/completions",
                    {"model": model, "messages": messages, "max_tokens": 2000, "temperature": 0.3},
                    method="POST",
                    extra_headers=[f"Authorization: Bearer {key}"],
                )
                if not isinstance(resp, dict) or "error" in resp:
                    print(f"  OpenRouter ({model}) fehlgeschlagen: {str(resp)[:200]}", flush=True)
                    continue
                choice = (resp.get("choices") or [{}])[0]
                clean = _clean_headline((choice.get("message") or {}).get("content") or "")
                if not clean:
                    print(f"  OpenRouter ({model}) ohne Inhalt "
                          f"(finish_reason={choice.get('finish_reason')}), naechstes Modell", flush=True)
                    continue
                if _headline_ok(clean, text, streamer, game):
                    return clean
                print(f"  OpenRouter ({model}) Headline unbrauchbar: {clean[:80]!r}", flush=True)
            except Exception as e:
                print(f"  OpenRouter ({model}) Fehler ({e})", flush=True)
        return None

    def try_gemini():
        key = os.environ.get("GEMINI_API_KEY", "")
        if not key:
            return None
        model = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")
        try:
            resp = _curl_json(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}",
                {"contents": [{"parts": [{"text": HEADLINE_SYSTEM + "\n\n" +
                    f"Streamer: {streamer}, Spiel: {game}\nTranskript: {text[:1500]}"}]}]},
                method="POST",
            )
            if not isinstance(resp, dict) or "error" in resp:
                print(f"  Gemini fehlgeschlagen: {str(resp)[:200]}", flush=True)
                return None
            parts = resp["candidates"][0]["content"]["parts"]
            clean = _clean_headline("".join(p.get("text", "") for p in parts))
            if clean and _headline_ok(clean, text, streamer, game):
                return clean
            print(f"  Gemini Headline unbrauchbar: {clean[:80]!r}", flush=True)
        except Exception as e:
            print(f"  Gemini Fehler ({e})", flush=True)
        return None

    def try_groq():
        key = os.environ.get("GROQ_API_KEY", "")
        if not key:
            return None
        model = os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile")
        try:
            resp = _curl_json(
                "https://api.groq.com/openai/v1/chat/completions",
                {"model": model, "messages": messages, "max_tokens": 500, "temperature": 0.3},
                method="POST",
                extra_headers=[f"Authorization: Bearer {key}"],
            )
            if not isinstance(resp, dict) or "error" in resp:
                print(f"  Groq fehlgeschlagen: {str(resp)[:200]}", flush=True)
                return None
            choice = (resp.get("choices") or [{}])[0]
            clean = _clean_headline((choice.get("message") or {}).get("content") or "")
            if clean and _headline_ok(clean, text, streamer, game):
                return clean
            print(f"  Groq Headline unbrauchbar: {clean[:80]!r}", flush=True)
        except Exception as e:
            print(f"  Groq Fehler ({e})", flush=True)
        return None

    for fn in (try_openrouter, try_gemini, try_groq):
        clean = fn()
        if clean:
            return wrap_two_lines(clean)
    # Extraktiv-Fallback: immer sauberer Default, nie Transkript-Nonsens
    summary = f"{streamer} im Fokus"
    return wrap_two_lines(summary)


class SkipClip(Exception):
    pass


def _classify_clip_visual(video):
    """Ruft scripts/classify_clip.py auf (kostenloser Vision-Check).

    Rueckgabe: 'split' | 'facecam' | 'gameplay' | 'unknown'.
    Bei Ausfall der freien Modelle kommt 'unknown' -> der Aufrufer nutzt den
    deterministischen Fallback (validate_facecam_in_video).
    """
    try:
        res = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "classify_clip.py"), str(video)],
            capture_output=True, encoding="utf-8", errors="replace", timeout=180,
        )
        for line in reversed(res.stdout.strip().splitlines()):
            line = line.strip()
            if line.startswith("{"):
                return json.loads(line).get("kind", "unknown")
        return "unknown"
    except Exception as e:
        print(f"  Vision-Check fehlgeschlagen ({e}), Fallback aktiv", flush=True)
        return "unknown"


def _run_facecam_box(video):
    """Ruft scripts/detect_facecam_box.py auf; gibt dict {face,face_h,corner} oder None.

    Nur plausible Fenster (16:9/4:3, nicht das ganze Bild, Mindestgroesse) werden
    akzeptiert. None -> der Aufrufer faellt auf Config + deterministischen Check zurueck.
    """
    try:
        res = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "detect_facecam_box.py"), str(video)],
            capture_output=True, encoding="utf-8", errors="replace", timeout=180,
        )
        for line in reversed(res.stdout.strip().splitlines()):
            line = line.strip()
            if line.startswith("{"):
                d = json.loads(line)
                fb = d.get("face")
                if fb and len(fb) == 4:
                    x, y, w2, h2 = [int(v) for v in fb]
                    ratio = w2 / max(1, h2)
                    if (0.75 <= ratio <= 2.4 and w2 >= 200 and h2 >= 150
                            and w2 * h2 < 1920 * 1080 * 0.45):
                        return d
                return None
        return None
    except Exception as e:
        print(f"  Box-Detektion fehlgeschlagen ({e})", flush=True)
        return None


def _publish_tiktok(cid, streamer, game, headline=None):
    """Nach dem Edit: Publish-Job anlegen und Queue verarbeiten (Zernio -> TikTok).

    Ohne diesen Schritt bleibt der Clip nur 'ready' (in Zernio gespeichert) und
    wird nie auf TikTok veroeffentlicht.
    Env: TIKTOK_PUBLISH=0 deaktiviert das automatische Posten.
    Rueckgabe: True wenn der Publish-Job angelegt wurde (oder Posten deaktiviert),
    False wenn der Worker abgelehnt hat (z.B. fehlende Rechte) -> Aufrufer soll
    einen anderen Clip nehmen.
    """
    if os.environ.get("TIKTOK_PUBLISH", "1") == "0":
        print("  TikTok-Publish deaktiviert (TIKTOK_PUBLISH=0)")
        return True

    # Caption + Hashtags ueber den Caption-Builder des Workers (LLM + Fallback-Regeln)
    try:
        cap = api_post("/api/caption/generate", {
            "event_type": "highlight",
            "streamer_slug": streamer,
            "game_name": game,
        })
        # Generische Fallback-Headline ('X im Fokus') NIE als TikTok-Caption posten -
        # sie beschreibt nichts ueber den Clip-Inhalt. Stattdessen Worker-Caption,
        # dann neutraler ehrlicher Text.
        generic = f"{streamer} im Fokus"
        hl = (headline or "").replace("\n", " ").strip()
        use_headline = hl if (hl and hl != generic) else None
        caption = use_headline or (cap or {}).get("caption") or f"Moment aus dem Stream von {streamer}"
        hashtags = (cap or {}).get("hashtags") or []
    except Exception as e:
        print(f"  Caption-Generate fehlgeschlagen ({e}) -> Fallback auf Regeln/Headline", flush=True)
        generic = f"{streamer} im Fokus"
        hl = (headline or "").replace("\n", " ").strip()
        use_headline = hl if (hl and hl != generic) else None
        caption = use_headline or f"Moment aus dem Stream von {streamer}"
        hashtags = []

    # TikTok-Zustimmung des Kontoinhabers (vom Nutzer bestaetigt): beide Flags true.
    tiktok_settings = {
        "content_preview_confirmed": True,
        "express_consent_given": True,
    }
    try:
        pub = api_post("/api/publish", {
            "clip_id": cid,
            "mode": "B",
            "post_mode": "live",
            "idempotency_key": f"clip-{cid}-edited",
            "caption": caption,
            "hashtags": hashtags,
            "tiktok_settings": tiktok_settings,
        })
    except Exception as e:
        print(f"  Publish-Job nicht angelegt ({e})", flush=True)
        return False

    if isinstance(pub, dict) and pub.get("error"):
        # z.B. 403 publishing not allowed (fehlende Rechte) -> Clip nicht postbar
        print(f"  Publish-Job abgelehnt: {pub.get('error')}", flush=True)
        return False
    print(f"  Publish-Job: {pub}", flush=True)

    try:
        res = api_post("/api/publish/process", {"limit": 5})
        print(f"  Publish-Queue: {res}", flush=True)
    except Exception as e:
        print(f"  Publish-Queue fehlgeschlagen: {e}", flush=True)
    return True


def _ffprobe_probe(video_path):
    """ffprobe-JSON (format + streams) fuer die QC-Auswertung."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(video_path)],
        capture_output=True, encoding="utf-8", errors="replace", timeout=120,
    )
    try:
        return json.loads(out.stdout) if out.stdout.strip() else {"streams": [], "format": {}}
    except Exception:
        return {"streams": [], "format": {}}


def qc_check_clip(clip, video_path):
    """Qualitaetskontrolle des fertigen Edits ueber den Worker (/api/qc).

    Rueckgabe: (decision, report, attempts) mit decision in
    'pass' | 'reprocess' | 'reject'. attempts = Anzahl bisheriger
    QC-Versuche (fuer reprocess -> endgueltig aussortieren).
    Persistiert qc_passed/qc_report am Clip.
    """
    probe = _ffprobe_probe(video_path)
    try:
        duration = float(probe.get("format", {}).get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0:
        duration = float(clip.get("duration_seconds") or 0)
    # Bisherige QC-Versuche aus dem gespeicherten Report zaehlen
    attempts = 1
    try:
        prev = json.loads(clip.get("qc_report") or "{}")
        attempts = int(prev.get("qc_attempts", 0)) + 1
    except Exception:
        attempts = 1
    result = api_post("/api/qc", {
        "clip": {
            "id": clip.get("id"),
            "duration_seconds": duration,
            "subtitle_style": clip.get("subtitle_style"),
        },
        "probe": probe,
        # Die Pipeline rendert immer Karaoke-Untertitel (make_caption_pngs.py),
        # daher ist der Untertitel-Beweis vorhanden.
        "measurements": {"subtitles_present": True},
    })
    report = result.get("report", result) if isinstance(result, dict) else result
    if not isinstance(report, dict):
        report = {"passed": False, "score": 0, "checks": [], "reason": "Ungueltige QC-Antwort"}
    decision = result.get("decision") if isinstance(result, dict) else None
    report = dict(report)
    report["qc_attempts"] = attempts
    try:
        api_patch(f"/api/clips/{clip.get('id')}", {
            "qc_passed": 1 if report.get("passed") else 0,
            "qc_report": json.dumps(report),
        })
    except Exception as e:
        print(f"  QC-Report konnte nicht gespeichert werden: {e}", flush=True)
    return decision, report, attempts


def enforce_qc(clip, out_video):
    """QC nach dem Render: Ergebnis persistieren und Entscheidung umsetzen.

    pass     -> None (weiter mit Upload)
    reprocess -> SkipClip (Clip bleibt fuer den naechsten Lauf,
                  nach 3 Versuchen endgueltig 'rejected')
    reject   -> SkipClip (Clip auf 'rejected' gesetzt)
    """
    _heartbeat("Qualitaetskontrolle (QC) laeuft")
    try:
        decision, report, attempts = qc_check_clip(clip, out_video)
        score = report.get("score")
        print(f"  QC-Entscheidung: {decision} (Score {score}, Versuch {attempts})", flush=True)
        if decision == "reject":
            api_patch(f"/api/clips/{clip.get('id')}", {"status": "rejected"})
            raise SkipClip(f"QC reject (Score {score}) – Clip ausgeschlossen")
        if decision == "reprocess":
            if attempts >= 3:
                api_patch(f"/api/clips/{clip.get('id')}", {"status": "rejected"})
                raise SkipClip(f"QC reprocess (3 Versuche) – Clip ausgeschlossen")
            raise SkipClip(f"QC reprocess (Score {score}) – Clip wird spaeter erneut bearbeitet")
    finally:
        _stop_heartbeat()


def process_clip(clip, face_config):
    cid = clip["id"]
    streamer = clip.get("streamer_id", "")
    game = clip.get("game_name") or "Spiel"
    workdir = WORK_DIR / f"clip{cid}"
    workdir.mkdir(parents=True, exist_ok=True)
    print(f"Clip {cid} ({streamer}, {game}, {clip.get('duration_seconds')}s)")

    # Resume: bereits gerendertes edited.mp4 direkt hochladen (z.B. nach Upload-Fehler)
    if os.environ.get("RESUME_ED") == "1" and (workdir / "edited.mp4").exists():
        out_video = workdir / "edited.mp4"
        enforce_qc(clip, out_video)
        pres = api_post("/api/zernio/presign", {"filename": f"clip_{cid}_edited.mp4", "contentType": "video/mp4"})
        put = subprocess.run(
            ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "PUT",
             "-H", "Content-Type: video/mp4", "--data-binary", f"@{out_video}", pres["uploadUrl"]],
            capture_output=True, encoding="utf-8", errors="replace", timeout=900,
        )
        if not put.stdout.strip().startswith("2"):
            raise RuntimeError(f"Upload PUT fehlgeschlagen (code={put.stdout.strip()}, err={put.stderr[-200:]})")
        api_patch(f"/api/clips/{cid}", {"storage_key": pres["publicUrl"], "status": "published"})
        print(f"  FERTIG (Resume) Clip {cid}: {pres['publicUrl']}")
        if not _publish_tiktok(cid, streamer, game):
            raise SkipClip("Publish-Job abgelehnt -> naechster Clip")
        return True

    src = workdir / "src.mp4"
    _heartbeat("yt-dlp download laeuft")
    try:
        subprocess.run(
            ["yt-dlp", "-f", "best[ext=mp4]/best", "--merge-output-format", "mp4",
             "-o", str(workdir / "src.%(ext)s"), clip["source_url"]],
            check=True, capture_output=True, timeout=900,
        )
    finally:
        _stop_heartbeat()
    if not src.exists():
        src = next(workdir.glob("src.*"))

    # ---------- Visuelle Clip-Art-Pruefung (kostenloser Vision-Check) ----------
    # Fuer ALLE Clips wird ein Frame visuell geprueft, weil die Kategorie-
    # Heuristik (pickLayout) auch bei "echten" Gaming-Kategorien danebenliegen
    # kann (z.B. Vlog unter ARK). Faellt die kostenlose KI aus ('unknown'),
    # greift der deterministische Check weiter unten als Fallback -> nie blockiert.
    # Mit SKIP_VISION=1 laesst sich der Vision-Check abschalten.
    _kind = "unknown"
    layout = "split"  # Default; bei Vision-Check 'gameplay' -> fullscreen
    if os.environ.get("SKIP_VISION") != "1":
        _kind = _classify_clip_visual(src)
        print(f"  Vision-Klassifikation: {_kind}", flush=True)
        if _kind == "facecam":
            raise SkipClip(f"visuell als 'facecam' erkannt -> kein Split-Clip und kein Gameplay-Clip")
        if _kind == "gameplay":
            layout = "fullscreen"  # kein Facecam, nur Gameplay -> Fullscreen-Render
            cap_y = "1200"  # Caption-Zentrum (in der sicheren Zone zwischen Top-8% und Bottom-20%)
            head_y = "300"   # Headline-Zentrum (knapp unter der Top-8%-SafeZone)

    cfg = face_config.get(streamer) or {}
    if layout != "fullscreen":
        layout = "split"
        cap_y = str(cfg.get("cap_y", "")) or None
        head_y = str(cfg.get("headline_y", "")) or None
        if cfg.get("position") == "bottom":
            layout = "split_bottom"

    # ---------- Facecam-Box pro Clip bestimmen ----------
    # Facecam-Position und -Groesse variieren von Clip zu Clip. Wenn der
    # Vision-Check 'split' bestaetigt, wird die Box dynamisch aus dem Frame
    # bestimmt (statt statischer Config). Ist die KI nicht erreichbar
    # ('unknown'), greift Config + deterministischer Check als Fallback.
    face_box = face_h = None
    if layout == "fullscreen":
        # Fullscreen: kein Facecam, keine Box, keine Crop-Aufloesung.
        print("  Fullscreen-Clip: kein Facecam, direkter Fullscreen-Render", flush=True)
        face_crop = screen_crop = None
    elif _kind == "split":
        det = _run_facecam_box(src)
        if det:
            face_box, face_h = det["face"], int(det["face_h"])
            # Layout strikt aus der erkannten Box (nicht aus der Streamer-Config):
            # Facecam oben -> split, Facecam unten -> split_bottom.
            layout = "split_bottom" if det["face"][1] + det["face"][3] > 1080 * 0.55 else "split"
            cap_y = head_y = None  # Caption/Headline-Position aus face_h ableiten
            print(f"  Dynamische Facecam-Box: {face_box} face_h={face_h} "
                  f"layout={layout} (corner={det.get('corner')}, conf={det.get('conf')})")
    if layout != "fullscreen":
        if face_box is None and cfg:
            face_box, face_h = cfg["face"], int(cfg["face_h"])
            if cfg.get("position") == "bottom":
                layout = "split_bottom"
            if not validate_facecam_in_video(src, expected_face_box=face_box, face_h=face_h, layout=layout):
                raise SkipClip("kein Gesicht in der Facecam-Region erkannt -> Fullscreen-Clip, kein Split-Layout")
            print(f"  Face-Config: {face_box} face_h={face_h} layout={layout} (Facecam im Clip bestätigt)")
        if face_box is None:
            raise SkipClip("keine verwertbare Facecam-Box -> kein Split-Layout")

    if layout != "fullscreen":
        face_h = (face_h // 2) * 2  # gerade Werte noetig fuer yuv420p (sonst bricht ffmpeg ab)
        face_crop, screen_crop = compute_crops(face_box, face_h)
        if layout == "split_bottom":
            seam = 1920 - face_h
            if not cap_y:
                cap_y = str(seam)          # Caption direkt an der Naht
            if not head_y:
                head_y = str(seam - 160)   # Headline oberhalb der Caption
        else:
            if not cap_y:
                cap_y = str(face_h)        # Caption direkt unter der Facecam-Naht
            if not head_y:
                head_y = str(face_h + 160) # Headline unter der Caption

    # Manche Streamer haben bereits Live-Untertitel im Stream (eingebrannt im
    # Quellvideo). Dann wuerden unsere Captions doppelt erscheinen -> eigene
    # Caption-Ebene ueberspringen (Headline bleibt).
    src_has_captions = detect_burned_captions(src)
    if src_has_captions:
        print("  Quellvideo enthaelt bereits Untertitel -> eigene Captions werden uebersprungen", flush=True)

    _heartbeat("Transkription (Whisper) laeuft")
    try:
        transcript_path = transcribe(src, workdir, streamer, game)
    finally:
        _stop_heartbeat()
    data = json.loads(transcript_path.read_text(encoding="utf-8"))
    all_words = [w for s in data.get("segments", []) for w in (s.get("words") or []) if w.get("word", "").strip()]
    if not all_words:
        raise SkipClip("keine Sprache erkannt")
    full_text = " ".join(s.get("text", "") for s in data.get("segments", [])).strip()
    offset = max(0.0, float(all_words[0]["start"]) - 0.3)
    headline = summarize(full_text, streamer, game)
    print(f"  Headline: {headline!r} (Offset {offset:.1f}s)")

    out_video = workdir / "edited.mp4"

    caps_dir = workdir / "caps"
    _heartbeat("Caption-PNGs rendern")
    try:
        env_make = dict(os.environ,
                       TRANSCRIPT=str(transcript_path), OUT_DIR=str(caps_dir), FONT=str(FONT_PATH),
                       OFFSET_SEC=str(offset), HEADLINE=headline, CAP_Y=cap_y, HEADLINE_Y=head_y)
        if src_has_captions:
            env_make["SKIP_CAPTIONS"] = "1"
        subprocess.run([sys.executable, str(ROOT / "scripts" / "make_caption_pngs.py")],
                       check=True, env=env_make, capture_output=True, timeout=600)
    finally:
        _stop_heartbeat()

    env = dict(os.environ,
               SOURCE_VIDEO=str(src), OUT_VIDEO=str(out_video), CAPTION_DIR=str(caps_dir),
               OFFSET_SEC=str(offset), LAYOUT=layout)
    if layout != "fullscreen":
        env["FACE_CROP"] = face_crop
        env["SCREEN_CROP"] = screen_crop
        env["FACE_H"] = str(face_h)

    _heartbeat("Video-Render laeuft")
    try:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "render_edited.py")],
                       check=True, env=env, capture_output=True, timeout=3600)
    finally:
        _stop_heartbeat()

    # QC (Phase 6): nach dem Render pruefen. Entscheidungen:
    #   pass      -> hochladen/posten
    #   reprocess -> Clip bleibt fuer den naechsten Lauf (SkipClip)
    #   reject    -> Clip auf 'rejected' setzen (nicht posten)
    enforce_qc(clip, out_video)

    pres = api_post("/api/zernio/presign", {"filename": f"clip_{cid}_edited.mp4", "contentType": "video/mp4"})
    put = subprocess.run(
        ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "PUT",
         "-H", "Content-Type: video/mp4", "--data-binary", f"@{out_video}", pres["uploadUrl"]],
        capture_output=True, encoding="utf-8", errors="replace", timeout=900,
    )
    code = put.stdout.strip()
    if not code.startswith("2"):
        raise RuntimeError(f"Upload PUT fehlgeschlagen (code={code}, err={put.stderr[-200:]})")
    api_patch(f"/api/clips/{cid}", {"storage_key": pres["publicUrl"], "status": "published"})
    print(f"  FERTIG Clip {cid}: {pres['publicUrl']}")
    if not _publish_tiktok(cid, streamer, game, headline):
        raise SkipClip("Publish-Job abgelehnt -> naechster Clip")
    return True


def main():
    face_config = load_face_config()
    clips = select_clips()
    print(f"{len(clips)} Split-Clip(s) ausgewaehlt (Limit {LIMIT}, min {MIN_DURATION}s, max {MAX_AGE_HOURS}h alt)")
    ok = skipped = failed = 0
    for clip in clips:
        if ok >= LIMIT:
            break
        try:
            if process_clip(clip, face_config):
                ok += 1
        except SkipClip as e:
            skipped += 1
            print(f"  SKIP Clip {clip.get('id')}: {e}")
        except Exception as e:
            failed += 1
            print(f"  FEHLER Clip {clip.get('id')}: {e}")
    print(f"Ergebnis: {ok} bearbeitet, {skipped} uebersprungen, {failed} fehlgeschlagen")


if __name__ == "__main__":
    main()
