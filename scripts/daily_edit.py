#!/usr/bin/env python3
"""
Taegliche Edit-Pipeline NUR fuer Split-Screen-Clips (Facecam + Bildschirm):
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
    """JSON-Call via curl (zuverlaessiger als urllib auf Windows/CI)."""
    cmd = ["curl", "-s", "--max-time", "300", "-X", method, url]
    for h in (extra_headers or []):
        cmd += ["-H", h]
    inp = None
    if payload is not None:
        cmd += ["-H", "Content-Type: application/json", "--data-binary", "@-"]
        inp = json.dumps(payload)
    res = subprocess.run(cmd, input=inp, capture_output=True, text=True, timeout=400)
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(f"curl {method} {url} fehlgeschlagen: {res.stderr[-300:]}")
    return json.loads(res.stdout)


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
        for c in api_get(f"/api/clips?status={status}&limit=200").get("clips", []):
            pool[c["id"]] = c
    now = datetime.now(timezone.utc)
    picked = []
    for c in pool.values():
        if c.get("layout") != "split":
            continue
        if (c.get("duration_seconds") or 0) < MIN_DURATION:
            continue
        if "edited" in (c.get("storage_key") or ""):
            continue  # schon editiert
        created = parse_created(c.get("created_at", ""))
        if created and now - created > timedelta(hours=MAX_AGE_HOURS):
            continue
        if not c.get("source_url"):
            continue
        picked.append(c)
    picked.sort(key=lambda c: c.get("created_at", ""), reverse=True)
    # Mehr Kandidaten als das Limit: Uebersprungene (z.B. kein Split-Layout
    # trotz Kategorie) sollen die Tages-Slots nicht verbrennen.
    return picked[:LIMIT * 4]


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


def validate_facecam_in_video(video, expected_face_box=None):
    """Prüft, ob im Video eine Facecam-Sichtbarkeit vorliegt.

    Nutzt ffmpeg zur Frameextraktion und PIL zur Farbanalyse (ohne OpenCV,
    da opencv-python-headless auf CI-Runnern keine Haar-Kaskaden liefert).

    Args:
        video: Pfad zur Videodatei
        expected_face_box: Optional [x, y, w, h] in 1920x1080 Koordinaten
            aus der Config. Wenn angegeben, wird geprüft, ob in dieser
            Region hautfarbene Pixel / hohe Farbvarianz vorliegen (Facecam).
            Wenn None, wird das gesamte Video geprüft.

    Returns:
        True wenn Facecam-Sichtbarkeit bestätigt, False sonst.
    """
    import subprocess
    import tempfile
    import os
    from PIL import Image

    tmpdir = tempfile.mkdtemp(prefix="facecheck_")
    W = 1920
    H = 1080
    frames = []

    # Dauer abfragen
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", video],
        capture_output=True, text=True, timeout=60,
    )
    try:
        duration = float(probe.stdout.strip())
    except Exception:
        duration = 60.0

    # 3 Frames extrahieren (20%, 50%, 80%)
    for frac in (0.2, 0.5, 0.8):
        t = duration * frac
        out = os.path.join(tmpdir, f"frame_{int(frac*100)}.png")
        subprocess.run(
            ["ffmpeg", "-y", "-ss", str(max(0, t - 0.1)), "-i", video,
             "-frames:v", "1", out],
            capture_output=True, timeout=60,
        )
        if os.path.exists(out):
            frames.append(out)

    def analyze_region(img_path, box=None):
        """Prüft auf Hautfarben/hohe Varianz. box=None → gesamtes Bild."""
        img = Image.open(img_path).convert("RGB")
        iw, ih = img.size
        if box:
            x0 = max(0, int(box[0] - box[2] * 0.1))
            y0 = max(0, int(box[1] - box[3] * 0.1))
            x1 = min(iw, int(box[0] + box[2] * 1.1))
            y1 = min(ih, int(box[1] + box[3] * 1.1))
            region = img.crop((x0, y0, x1, y1))
        else:
            region = img
        # Skalieren für Geschwindigkeit
        region.thumbnail((160, 160))
        pixels = list(region.getdata())
        n = len(pixels)
        if n == 0:
            return False, 0

        # Hautfarben-Test (YCbCr-artig einfach in RGB): warm, nicht zu dunkel,
        # nicht zu grell; R > G > B typisch für Haut
        skin = 0
        r_sum = g_sum = b_sum = 0
        r_min, r_max = 255, 0
        for (r, g, b) in pixels:
            r_sum += r; g_sum += g; b_sum += b
            r_min = min(r_min, r); r_max = max(r_max, r)
            if r > 95 and g > 40 and b > 20 and r > g > b and (r - b) > 15 and (r - g) > 10:
                skin += 1
        # Farbvarianz
        var_r = (r_max - r_min) / 255.0
        skin_ratio = skin / n
        return skin_ratio > 0.08 or var_r > 0.35, skin_ratio

    results = []
    for f in frames:
        ok, ratio = analyze_region(f, expected_face_box)
        results.append(ok)
    import shutil
    shutil.rmtree(tmpdir, ignore_errors=True)
    return any(results)


def transcribe(video, workdir, streamer, game):
    prompt = f"Der Streamer {streamer} spricht Deutsch. Spiel: {game}."
    try:
        from faster_whisper import WhisperModel

        model = WhisperModel(os.environ.get("WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as ex:
            fut = ex.submit(model.transcribe,
                             str(video), language="de", word_timestamps=True, vad_filter=True, initial_prompt=prompt)
            try:
                segments, _info = fut.result(timeout=900)
            except concurrent.futures.TimeoutError:
                raise RuntimeError(f"Whisper-Transkription Timeout nach 900s fuer {video}")
        data = {"segments": []}
        for seg in segments:
            data["segments"].append({
                "start": seg.start, "end": seg.end, "text": seg.text,
                "words": [{"word": w.word, "start": w.start, "end": w.end} for w in (seg.words or [])],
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
    out = workdir / "transcript.json"
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return out


def wrap_two_lines(text, max_chars=24):
    words = text.split()
    lines, cur = [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > max_chars:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur:
        lines.append(cur)
    return "\\n".join(lines[:2])


def summarize(text, streamer, game):
    key = os.environ.get("OPENROUTER_API_KEY", "")
    if key:
        try:
            resp = _curl_json(
                "https://openrouter.ai/api/v1/chat/completions",
                {
                    "model": os.environ.get("OPENROUTER_MODEL", "openrouter/free"),
                    "messages": [
                        {"role": "system", "content": "Formuliere eine knappe deutsche TikTok-Headline als Zusammenfassung des Clips: maximal 7 Woerter, ein Satz, ohne Anfuehrungszeichen, ohne Emoji, in Satz-Schreibweise."},
                        {"role": "user", "content": f"Streamer: {streamer}, Spiel: {game}\nTranskript: {text[:1500]}"},
                    ],
                    "max_tokens": 1000, "temperature": 0.3,
                    "reasoning": {"exclude": True},
                },
                method="POST",
                extra_headers=[f"Authorization: Bearer {key}"],
            )
            if not isinstance(resp, dict) or "error" in resp:
                print(f"  OpenRouter-Antrag fehlgeschlagen: {str(resp)[:300]}", flush=True)
                raise RuntimeError("openrouter error")
            message = (resp.get("choices") or [{}])[0].get("message") or {}
            content = message.get("content") or ""
            finish_reason = (resp.get("choices") or [{}])[0].get("finish_reason") or "unknown"
            if not content:
                print(f"  OpenRouter-Antwort ohne Inhalt (finish_reason={finish_reason}), Fallback aktiv", flush=True)
                raise RuntimeError("empty openrouter content")
            clean = content.strip().strip('"').split("\n")[0].strip()
            if not clean:
                print("  OpenRouter-Antwort ohne Inhalt, Fallback aktiv", flush=True)
                raise RuntimeError("empty openrouter content")
            if 0 < len(clean) <= 60:
                # Validierung: kein einfacher Transkript-Satz (maximal 2 gemeinsame
                # Worter mit Transkript, ausgenommen Streamer/Spielname; Spielname
                # im Content wird nicht gegen die Überschneidung gewertet)
                content_words = set(clean.lower().split())
                transcript_words = set(text.lower().split())
                allowed = {w.lower() for w in (streamer, game) if w}
                # Spielname vom Abzug ausschließen: wenn Headline "ARK" enthält,
                # ist das keine Ähnlichkeit zum Transkript, das ist nur der Spielname
                content_no_game = content_words - {game.lower()} if game else content_words
                transcript_no_game = transcript_words - {game.lower()} if game else transcript_words
                common = (content_no_game & transcript_no_game) - allowed
                if len(common) > 2:
                    print(f"  OpenRouter-Content zu nah am Transkript ({common}), Fallback aktiv", flush=True)
                    raise RuntimeError("content too similar to transcript")
                return wrap_two_lines(clean)
        except Exception as e:
            print(f"  OpenRouter-Summary fehlgeschlagen ({e}), Fallback aktiv")
    # Extraktiv-Fallback: immer sauberer Default, nie Transkript-Nonsens
    # Neutraler Default, der faktisch nicht falsch ist (vermeidet "spielt {game}" bei
    # Non-Game-Clips wie "Special Events")
    summary = f"{streamer} im Fokus"
    return wrap_two_lines(summary)


class SkipClip(Exception):
    pass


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
        pres = api_post("/api/zernio/presign", {"filename": f"clip_{cid}_edited.mp4", "contentType": "video/mp4"})
        put = subprocess.run(
            ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "PUT",
             "-H", "Content-Type: video/mp4", "--data-binary", f"@{out_video}", pres["uploadUrl"]],
            capture_output=True, text=True, timeout=900,
        )
        if not put.stdout.strip().startswith("2"):
            raise RuntimeError(f"Upload PUT fehlgeschlagen (code={put.stdout.strip()}, err={put.stderr[-200:]})")
        api_patch(f"/api/clips/{cid}", {"storage_key": pres["publicUrl"], "status": "ready"})
        print(f"  FERTIG (Resume) Clip {cid}: {pres['publicUrl']}")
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

    cfg = face_config.get(streamer)
    layout = "split"

    # ---------- Unterscheidung Clip-Art ----------
    # Ein Clip wird nur als Split-Clip behandelt, wenn die Quelle
    # tatsaechlich eine Facecam-Region enthält. Ein reiner Fullscreen-Clip
    # (nur Gameplay oder nur Gesicht, kein Split) wird übersprungen und
    # später über einen separaten Edit-Weg behandelt (Referenzen folgen).
    if cfg:
        face_box, face_h = cfg["face"], int(cfg["face_h"])
        cap_y = str(cfg.get("cap_y", "")) or None
        head_y = str(cfg.get("headline_y", "")) or None
        if cfg.get("position") == "bottom":
            layout = "split_bottom"
        # Gesicht prüfen: muss in der Config-Region erkannt werden.
        # Wird kein Gesicht in der erwarteten Region gefunden, ist der Clip
        # ein Fullscreen-Clip (auch wenn woanders im Video ein Gesicht ist)
        # und wird übersprungen.
        if not validate_facecam_in_video(src, expected_face_box=face_box):
            raise SkipClip("kein Gesicht in der Facecam-Region erkannt -> Fullscreen-Clip, kein Split-Layout")
        print(f"  Face-Config: {face_box} face_h={face_h} layout={layout} (Facecam im Clip bestätigt)")
    else:
        # Kein Config-Eintrag für diesen Streamer -> Skip (kein OpenCV-Fallback)
        raise SkipClip("kein Facecam-Config für Streamer -> kein Split-Layout möglich")

    face_h = (face_h // 2) * 2  # gerade Werte noetig fuer yuv420p (sonst bricht ffmpeg ab)
    face_crop, screen_crop = compute_crops(face_box, face_h)
    if layout == "split_bottom":
        seam = 1920 - face_h
        if not cap_y:
            cap_y = str(seam - 400)   # Captions tiefer, nah am Facecam-Strip
        if not head_y:
            head_y = str(seam - 800)  # Headline höher, über den Captions
    else:
        if not cap_y:
            cap_y = str(face_h - 89)
        if not head_y:
            head_y = str(face_h + 31)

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

    caps_dir = workdir / "caps"
    env = dict(os.environ,
               TRANSCRIPT=str(transcript_path), OUT_DIR=str(caps_dir), FONT=str(FONT_PATH),
               OFFSET_SEC=str(offset), HEADLINE=headline, CAP_Y=cap_y, HEADLINE_Y=head_y)
    _heartbeat("Caption-PNGs rendern")
    try:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "make_caption_pngs.py")],
                       check=True, env=env, capture_output=True, timeout=600)
    finally:
        _stop_heartbeat()

    out_video = workdir / "edited.mp4"
    env = dict(os.environ,
               SOURCE_VIDEO=str(src), OUT_VIDEO=str(out_video), CAPTION_DIR=str(caps_dir),
               OFFSET_SEC=str(offset), LAYOUT=layout,
               FACE_CROP=face_crop, SCREEN_CROP=screen_crop, FACE_H=str(face_h))
    _heartbeat("Video-Render laeuft")
    try:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "render_edited.py")],
                       check=True, env=env, capture_output=True, timeout=3600)
    finally:
        _stop_heartbeat()

    pres = api_post("/api/zernio/presign", {"filename": f"clip_{cid}_edited.mp4", "contentType": "video/mp4"})
    put = subprocess.run(
        ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "PUT",
         "-H", "Content-Type: video/mp4", "--data-binary", f"@{out_video}", pres["uploadUrl"]],
        capture_output=True, text=True, timeout=900,
    )
    code = put.stdout.strip()
    if not code.startswith("2"):
        raise RuntimeError(f"Upload PUT fehlgeschlagen (code={code}, err={put.stderr[-200:]})")
    api_patch(f"/api/clips/{cid}", {"storage_key": pres["publicUrl"], "status": "ready"})
    print(f"  FERTIG Clip {cid}: {pres['publicUrl']}")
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
