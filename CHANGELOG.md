# Changelog – GTA Clipping Platform

Alle relevanten Änderungen werden in dieser Datei dokumentiert.

## [0.1.0] – 2026-11-17 – Phase 0: Machbarkeitsanalyse

### Hinzugefügt
- `docs/PHASE0_FEASIBILITY.md`: Machbarkeitsbericht mit Kernfragen
- `ARCHITECTURE.md`: Vollständige Cloud-Architektur (GitHub, Cloudflare, Supabase, OpenRouter, Zernio)
- `ROADMAP.md`: 10-Phasen-Plan (Phase 0-9)
- `DECISIONS.md`: 12 Architekturentscheidungen (D001-D012)
- `COSTS_AND_LIMITS.md`: Kostenübersicht aller Dienste mit Limits und Kostenfallen
- `TEST_REPORT.md`: Testergebnisse Phase 0 (10/10 bestanden)
- `PROJECT_STATUS.md`: Aktueller Projektstatus

### Recherche
- OpenRouter kostenlose Modelle identifiziert
- Zernio API dokumentiert (Media Upload, Posts, TikTok Settings)
- GitHub Actions Limits geprüft (2000 Min/Monat, 6h/Job)
- Cloudflare Limits geprüft (Workers, D1, R2, Pages)
- Supabase Limits geprüft (500 MB, 7d Inaktivität)
- Twitch API dokumentiert (Helix, EventSub, Rate-Limits)
- Open-Source-Referenzen analysiert (PeakCut, SharkyClips, Auto Video Editor, Stream Clipper, auto-editor)

### Entscheidungen
- D001: Cloud-Anbieter (GitHub + Cloudflare + Supabase + OpenRouter + Zernio)
- D002: Videoverarbeitung in GitHub Actions
- D003: Chat-Erfassung via EventSub
- D004: Datenhaltung: D1 + Supabase
- D005: KI-Modelle: OpenRouter kostenlos
- D006: Zernio als einziger Publisher
- D007: Rechte- und Berechtigungssystem
- D008: Open-Source-Referenzen (nur Referenz, keine Integration)
- D009: Videozugriff nur autorisiert
- D010: Kostenkontrolle und Pausierung
- D011: Zwei Betriebsmodi (A: Kontrollmodus, B: Automatik)
- D012: Duplikaterkennung (Multi-Layer)

### Hinzugefügt (Fortsetzung)
- 4 Referenz-Clips heruntergeladen (yt-dlp) und lokal analysiert
- Whisper-Transkription (deutsch, `base`-Modell) für alle 4 Clips
- Kontaktbögen (ffmpeg 3×3-Grid) zur visuellen Analyse
- `referenzen/STILANALYSE.md`: Stil-Prinzipien (Hook, Wort-für-Wort-Text, Kontrast, Safe Zone, Tempo)
- `referenzen/README.md`: Quellen und Nutzungsregeln

### Geändert
- `.gitignore`: Medien und Analyse-Dateien korrekt ausgeschlossen (negative Muster entfernt)

### Behoben
- Keine (Phase 0, nur Analyse)

---

## [Unreleased] – Konzeptänderung: Alle Streams statt nur GTA

### Hinzugefügt
- `worker/src/lib/twitch.js`: `isRelevantCategory()` ersetzt `isGtaCategory()` (immer true), alle Streams werden als `is_gta=1` gespeichert
- `worker/src/index.js`: Hype-Erkennung filtert nicht mehr nach `is_gta = 1`, sondern nach allen offenen Sessions
- Konfiguration: Keine GTA-Einschränkung mehr, alle deutschen Streamer werden überwacht

### Dokumentation
- `PLAN.md`: Phase 2 angepasst (alle Streamer relevant)
- `PROJECT_STATUS.md`: Twitch-Helix-Integration aktualisiert

## [Unreleased] – Phase 9: Automatisierung

### Hinzugefügt
- `scripts/orchestrator.mjs`: tägliche Pipeline (Streamer → Chat → Hype → Clip → QC → Publish → Performance)
- `scripts/cost_monitor.mjs`: Kontingent-Überwachung (Warnung 75%, Pause 95%)
- `worker/src/index.js`: /api/cron, /api/chat/collect, /api/plan-clips, /api/qc/run-all Endpunkte
- `.github/workflows/daily.yml`: täglicher Cron 19:00 Europe/Berlin
- `.github/workflows/chat_collector.yml`: (Nutzer muss anlegen – Schreibzugriff blockiert)

### Dokumentation
- `PLAN.md`: Phase 9 abgehakt
- `PROJECT_STATUS.md`: alle Phasen 0-9 abgeschlossen

## [Unreleased] – Phase 8: Performance-Analyse

### Hinzugefügt
- `worker/src/lib/performance.js`: storePerformance(), getClipPerformance(), getAllPerformance(), getPerformanceByStreamer(), getHypeVsPerformance(), recordScoringVersion(), getScoringVersions(), compareScoringVersions()
- `worker/src/lib/performance.test.js`: 5 Tests
- `worker/src/index.js`: POST /api/performance/store, GET /api/performance/clip, GET /api/performance/all, GET /api/performance/streamer, GET /api/performance/hype-vs-performance, POST /api/scoring/version, GET /api/scoring/versions
- `db/d1_schema.sql`: scoring_versions-Tabelle (Modellversionierung)

### Dokumentation
- `PLAN.md`: Phase 8 abgehakt
- `PROJECT_STATUS.md`: 104/104 Tests

## [Unreleased] – Phase 7: Zernio Publishing (Teil 2)

### Hinzugefügt
- `worker/src/lib/publish_queue.js`: processPublishingQueue() (Rechte-Check, TikTok-Zustimmung, Duplikatschutz, Retry max 3, Kapazitätsfehler-Pause), retryJob()
- `worker/src/lib/publish_queue.test.js`: 4 Tests
- `worker/src/lib/captions.js`: buildCaptionRules(), buildCaption() (OpenRouter nur `:free`), normalizeHashtags(), validateCaptionText() (kein Clickbait/erfundene Zahlen), isFreeModel()
- `worker/src/lib/captions.test.js`: 12 Tests
- `worker/src/index.js`: POST /api/publish/process, POST /api/publish/retry, POST /api/caption/build, POST /api/caption/generate

### Behoben
- `publish_queue.js`: tiktok_settings wurde als String statt Objekt an requireTiktokConsent übergeben → JSON.parse

## [Unreleased] – Phase 7: Zernio Publishing (Teil 1)

### Hinzugefügt
- `worker/src/lib/zernio.js`: zernioPresign(), zernioUploadFile(), zernioCreatePost(), zernioGetPost(), requireTiktokConsent() (keine hardcodierten Zustimmungen), createPublishingJob(), updatePublishingJob(), storeZernioPost(), handleZernioWebhook()
- `worker/src/lib/zernio.test.js`: 9 Tests (Consent, Presign, Post, Idempotency, Webhook)
- `worker/src/index.js`: GET /api/zernio/post, POST /api/zernio/webhook, POST /api/zernio/consent-check

### Dokumentation
- `PLAN.md`: Phase 7 teilweise abgehakt
- `PROJECT_STATUS.md`: 83/83 Tests

## [Unreleased] – Phase 6: Qualitätskontrolle

### Hinzugefügt
- `worker/src/lib/qc.js`: runQC() (Auflösung, Seitenverhältnis, Codec, Länge, Audiospur, Schwarze Bereiche, Untertitel), qcDecision() (pass/reprocess/reject), parseBlackDetect()
- `worker/src/lib/qc.test.js`: 9 Tests
- `worker/src/index.js`: POST /api/qc Endpunkt

### Dokumentation
- `PLAN.md`: Phase 6 abgehakt
- `PROJECT_STATUS.md`: 73/73 Tests

## [Unreleased] – Phase 5: KI-Bearbeitung (Teil 2)

### Hinzugefügt
- `scripts/transcribe_clip.mjs`: Whisper-Transkription (deutsch, wortgenau, CI-fähig)
- `scripts/render_final.mjs`: finaler 9:16-Render (crop+scale, ASS-Overlay, Musik-Mix, H.264/AAC, ffprobe-Validierung)

## [Unreleased] – Phase 5: KI-Bearbeitung (Teil 1)

### Hinzugefügt
- `worker/src/lib/subtitles.js`: buildSubtitleCards(), wrapText(), checkSafeZone(), subtitleBox(), generateAssSubtitles(), storeSubtitles()
- `worker/src/lib/subtitles.test.js`: 10 Tests (3 Wörter/Karte, Zeilenumbruch, Safe Zone, ASS-Format)
- `worker/src/lib/reframe.js`: computeCrop(), pickPrimarySubject(), computeCropTrack(), cropFilter(), reframeFilter()
- `worker/src/lib/reframe.test.js`: 7 Tests (Rand-Handling, Dead Zone, Glättung, Face-Priorität)
- `worker/src/index.js`: GET /api/subtitles, POST /api/subtitles/build, POST /api/reframe

### Dokumentation
- `PLAN.md`: Phase 5 teilweise abgehakt
- `PROJECT_STATUS.md`: 62/62 Tests

## [Unreleased] – Phase 4: Videoverarbeitung (Abschluss)

### Hinzugefügt
- `worker/src/lib/fusion.js`: fuseEvents() (10s-Fenster, vereint chat/audio/video zu fused Event, Score-Basis 40 + 10 pro Typ)
- `worker/src/lib/fusion.test.js`: 4 Tests
- `scripts/render_clip.mjs`: FFmpeg-Clip-Render für GitHub Actions (9:16, 1080×1920, H.264/AAC)
- `worker/src/index.js`: PATCH /api/clips/:id, GET /api/clips?status=, GET /api/clips/:id, GET /api/sources?streamer_id=, GET /api/sources/presign, PUT /api/sources/put, GET /api/fuse-events, Duplikatschutz in planClip
- Duplikatschutz verdrahtet: Event-Duplikat-Check + processed_windows

### Dokumentation
- `PLAN.md`: Phase 4 vollständig abgehakt
- `PROJECT_STATUS.md`: 41/41 Tests

## [Unreleased] – Phase 4: Videoverarbeitung (Fortsetzung)

### Hinzugefügt
- `worker/src/lib/audio.js`: analyzeAudioSegments() (Lautstärke-Spike, Sprechphase, Stille), audioEventScore()
- `worker/src/lib/audio.test.js`: 7 Tests (Spike, Sprechphase, Stille)
- `worker/src/lib/video.js`: analyzeVideoFrames() (Szenewechsel, Bewegung, Gesicht, GTA-HUD), videoEventScore()
- `worker/src/lib/video.test.js`: 6 Tests (Szenenwechsel, Bewegung, Gesicht, GTA-HUD, ruhige Frames)
- `db/d1_schema.sql`: `video_sources`-Tabelle (bereits Phase 4-Teil 1)

### Dokumentation
- `PLAN.md`: Phase 4 teilweise abgehakt

## [Unreleased] – Phase 4: Videoverarbeitung

### Hinzugefügt
- `worker/src/lib/clip.js`: planClipWindow() (Peak ±5s, Mindest-/Höchstlänge, Clamping an Quelle), relativeSeconds() (ISO→Sekunden), isSourceKindAllowed(), clipJobKey()
- `worker/src/lib/clip.test.js`: 7 Tests (symmetrischer Kontext, Videoanfang/Ende, Höchstlänge, kurze Quelle, ungültige Eingaben)
- `worker/src/index.js`: `/api/sources` (GET/POST, nur autorisierte Typen + Rechte-Check + permission_ref), `/api/plan-clip` (Clip-Kandidat aus Event ableiten)
- `db/d1_schema.sql`: `video_sources`-Tabelle (nur autorisierte Quellen)

### Dokumentation
- `PLAN.md`: Phase 4 teilweise abgehakt

## [Unreleased] – Phase 3: Hype-Erkennung

### Hinzugefügt
- `worker/src/lib/hype.js`: Chat-Metriken, Spam-Erkennung, Hype-Score 0–100, Virality-Score, Konfidenz-Dämpfung bei <20 Nachrichten
- `worker/src/lib/hype-detect.test.js`: 7 Tests für Metriken, Spam, Keyword-Einzelentscheidung
- `worker/src/index.js`: `detectHype()` (Chat-Fenster 60s, Score, Event-Anlage, Rechte-, Duplikat-Check), `/api/hype-detect` (GET), Cron ruft Hype-Erkennung auf
- `worker/src/lib/twitch.js`: (Phase 2, unverändert)

### Dokumentation
- `PLAN.md`: Phase 3 abgehakt
- `PROJECT_STATUS.md`: Phase 3 abgeschlossen

## [Unreleased] – Phase 2: Streamer-Monitoring

### Hinzugefügt
- `worker/src/lib/twitch.js`: Twitch-Helix-Integration (App Access Token mit Caching in D1, Get Streams für bis zu 100 Logins pro Request, GTA-Kategorie-Erkennung, Session-Synchronisation starten/beenden/aktualisieren)
- `worker/src/index.js`: `/api/chat` Endpunkt (anonyme Chat-Nachrichten speichern, session-basiert), Cron nutzt `syncStreamStatuses()` statt Platzhalter
- `scripts/chat_collector.mjs`: anonymer IRC-Chat-Collector (justinfan-Bot, kein OAuth, zeitlich begrenzt für GitHub Actions)
- `.github/workflows/chat_collector.yml`: (NUTZER MUSS ANLEGEN – Schreibzugriff auf workflows blockiert)

### Dokumentation
- `docs/ZEITZONEN.md`: Cron-Zeitzonen-Hinweise (CET/MESZ)
- `PLAN.md`: Phase 2 abgehakt
- `PROJECT_STATUS.md`: Phase 2 abgeschlossen

## [Unreleased] – Phase 1: Projektgrundlage

### Hinzugefügt
- `worker/`: Cloudflare Worker API (12 Endpunkte), Libs für DB, Rechte, Kosten, Hype-Scoring, Dedupe
- `dashboard/`: Grundgerüst (6 Bereiche, dunkel, responsive)
- `config/defaults.json`: Scoring-Gewichtungen, Clip-Parameter, Safe Zone, Retention, Cost-Limits
- `config/streamers.example.json`: 5 Start-Streamer als Kandidaten
- `db/d1_schema.sql`: 19 Tabellen (Users, Streamers, Platforms, Sessions, Chat, Events, Scores, Clips, Subtitles, Captions, Permissions, PublishingJobs, ZernioPosts, PerformanceMetrics, ProcessingJobs, ErrorLogs, Settings, ResourceUsage, ProcessedWindows)
- `db/d1_seed.sql`: Seed für 5 Streamer + Rechte-Status `unchecked`
- `.github/workflows/ci.yml`: Tests, Lint, Cost-Guard (keine Secrets im Code)
- `.github/workflows/daily.yml`: Skeleton für tägliche Pipeline (Cron 18:00 UTC = 19:00 Berlin)
- `.github/workflows/test.yml`: Unit-Tests bei Push/PR
- `docs/INSTALL.md`: Installations- und Bedienungsanleitung
- `docs/ZEITZONEN.md`: Zeitzonen-Hinweise (Cron, Umstellung)
- `worker/src/lib/*.test.js`: Unit-Tests für DB, Hype, Dedupe, Rights, Costs
- `package.json`, `wrangler.toml`, `.env.example`: Konfiguration

### Geändert
- `PLAN.md`: Phase 1 weitgehend abgehakt
- `PROJECT_STATUS.md`: Status auf Phase 1 aktualisiert
