# Plan – GTA Clipping Platform

Aktuelle Phase: **Phase 2 – Streamer-Monitoring** (Phase 0 und 1 abgeschlossen)

## Phase 0 – Machbarkeitsprüfung ✅
- [x] Anforderungen analysieren (MASTERPROMPT)
- [x] Cloud-Architektur recherchieren (GitHub, Cloudflare, Supabase)
- [x] Kostenlose Anbieter vergleichen (Kostenübersicht)
- [x] Aktuelle Limits prüfen (GitHub Actions, Cloudflare, Supabase, Zernio, Twitch, OpenRouter)
- [x] Zernio API dokumentieren (Media Presign, Posts, TikTok Settings)
- [x] GitHub Actions Kapazitäten prüfen
- [x] Videozugriff-Rechte dokumentiert (nur autorisierte Quellen)
- [x] Open-Source-Referenzen analysiert (PeakCut, SharkyClips, Auto Video Editor, Stream Clipper, auto-editor)
- [x] Entscheidungsmatrix erstellt
- [x] Machbarkeitsbericht: `docs/PHASE0_FEASIBILITY.md`
- [x] Referenz-Clips analysiert (4 Clips, deutsch, Stil-Prinzipien): `referenzen/STILANALYSE.md`

## Phase 1 – Projektgrundlage
- [x] GitHub Repository anlegen (privat) – lokal initialisiert, Push folgt mit Nutzer-Repo
- [x] Projektstruktur finalisieren (`worker/`, `dashboard/`, `config/`, `db/`, `docs/`, `tests/`)
- [x] Konfigurations-Schema (`config/defaults.json`): Twitch, Supabase, D1, R2, OpenRouter, Zernio, Scoring-Gewichtungen
- [x] Secrets-Konzept (GitHub Secrets, Umgebungsvariablen, `.env.example`, `wrangler secret put`)
- [x] Datenbank-Schema (D1): Users, Streamers, Platforms, Sessions, ChatMessages, DetectedEvents, EventScores, Clips, ClipSubtitles, ClipCaptions, Permissions, PublishingJobs, ZernioPosts, PerformanceMetrics, ProcessingJobs, ErrorLogs, Settings, ResourceUsage, ProcessedWindows
- [x] Cloud-Deployment-Grundgerüst (Cloudflare Pages, Workers, GitHub Actions Workflow-Skeleton)
- [x] Dashboard-Grundgerüst (Cloudflare Pages, dunkel, responsive, 6 Bereiche als Skelett)
- [x] Anmeldung (Supabase Auth, JWT) – Skelett in `worker/src/index.js` (`requireAuth`)
- [x] Logging-Konzept (GitHub Actions Logs, Workers Logs, Error-Tabelle)
- [x] Tests ausführen und Phase 1 abhaken (116/116 Unit-Tests bestanden, TEST_REPORT.md aktualisiert)
- [x] Nutzer: Repository angelegt, Secrets eingetragen, Deploy freigegeben (Worker live, Pipeline postet täglich auf TikTok)

## Phase 2 – Streamer-Monitoring
- [x] Twitch-Anbindung (Helix API, App-Access-Token mit Caching)
- [x] Stream-Erkennung (online/offline, Kategorie, **alle Streamer relevant – keine GTA-Einschränkung mehr**)
- [x] Chat-Erfassung (anonymes IRC via justinfan, kein OAuth; EventSub-Webhook erfordert channel:bot vom Streamer – nicht vorausgesetzt)
- [x] Streamer-Verwaltung (Dashboard: hinzufügen, entfernen, priorisieren) – Formular, ▲▼-Priorität, Monitoring-Toggle, Löschen; DELETE /api/streamers
- [x] Stream-Aktivität dokumentieren (Sessions, Zeitfenster, started_at/ended_at, is_gta=1 für alle)
- [x] Cron-Job (alle 5 Min) synchronisiert Live-Status in D1
- [x] /api/chat Endpunkt für anonyme Chat-Eingabe
- [x] Duplikatschutz & Rechte-Prüfung bereits in Phase 1 implementiert

## Phase 3 – Hype-Erkennung
- [x] Chat-Analyse (Metriken: Nachrichten/Sek, unique User, Emotes, Keywords)
- [x] Spam-Erkennung (Wiederholungen, follow-for-follow, zu kurze Nachrichten, >50% Spam-Anteil blockiert Hype)
- [x] Hype-Scoring (0–100, Gewichtung: Chat 30 %, Reaktionen 20 %, Sprache 20 %, Audio 15 %, Visuell 15 %)
- [x] Einzelne Keywords entscheiden NICHT allein (Konfidenz dämpft bei <20 Nachrichten im Fenster)
- [x] Ereigniserkennung (Hype-Momente mit Zeitstempel, peak_ts, Event-Typ aus Keywords)
- [x] Rechte-Prüfung vor Event-Anlage (Processing erlaubt?)
- [x] Duplikatschutz (Zeitfenster-Überlappung)
- [x] `/api/hype-detect` Endpunkt (GET) + Cron-Integration
- [ ] Synchronisierung Chat ↔ Video (Phase 4)

## Phase 4 – Videoverarbeitung
- [x] Autorisierte Videoquellen (`video_sources`-Tabelle, nur streamer_file/authorized_feed/published_vod, Rechte-Check + permission_ref)
- [x] Clip-Planung (`planClipWindow()`: Peak ±5s, Mindest- und Höchstlänge, clamping, reine Logik ohne I/O)
- [x] `/api/sources` (GET/POST) und `/api/plan-clip` (POST) Endpunkte
- [x] 25/25 Unit-Tests (inkl. clip.test.js)
- [x] Audioanalyse (`analyzeAudioSegments()`: Lautstärke-Spike, Sprechphase, Stille-nach-Ereignis; reine Logik, testbar)
- [x] Videoanalyse (`analyzeVideoFrames()`: Szenewechsel, Bewegung, Gesicht, GTA-HUD; reine Logik, testbar)
- [x] Ereigniszuordnung (`fusion.js`: Chat+Audio+Video innerhalb 10s zu einem fused Event, Score-Basis)
- [x] Clip-Erstellung (`scripts/render_clip.mjs`: FFmpeg-Schnitt 9:16 1080×1920 H.264/AAC für GitHub Actions)
- [x] Duplikaterkennung verdrahtet (`planClip` prüft Event-Duplikat, `processed_windows` verhindert Zeitfenster-Doppeleingabe)

## Phase 5 – KI-Bearbeitung
- [x] Untertitel-Engine (`buildSubtitleCards`, `wrapText`, `checkSafeZone`, `generateAssSubtitles`, 10 Tests)
- [x] Safe-Zone-Prüfung (unten 20%, rechts 15%, oben 8%)
- [x] Reframing (`computeCropTrack`, Glättung, Dead Zone, ffmpeg-Filter, 7 Tests)
- [x] Spracherkennung (`scripts/transcribe_clip.mjs`: Whisper, deutsche Transkription, Zeitstempel, CI-fähig)
- [x] 9:16-Rendering (`scripts/render_final.mjs`: crop+scale, ASS-Overlay, Musik-Mix, H.264/AAC, ffprobe-Validierung)
- [ ] Dynamische Zooms (je nach Ereignistyp)

## Phase 6 – Qualitätskontrolle
- [x] `runQC()`: Auflösung, Seitenverhältnis, Codec, Länge, Audiospur, Schwarze Bereiche, Untertitel
- [x] `qcDecision()`: pass / reprocess / reject
- [x] `/api/qc` Endpunkt (POST)
- [x] 9 QC-Tests
- [x] Fehlerbehandlung (erneut verarbeiten oder aussortieren) – QC nach Render via /api/qc; reject → Status 'rejected', reprocess → SkipClip bis 3 Versuche (dann 'rejected'); MAX_DURATION-Filter (45s) in select_clips

## Phase 7 – Zernio
- [x] `zernio.js`: Presign, Upload-File, Create Post, Get Post, requireTiktokConsent (keine hardcodierten Zustimmungen)
- [x] `zernio.test.js`: 9 Tests (Consent-Prüfung, Presign, Post mit Idempotency-Key, 409, Webhook)
- [x] `/api/zernio/post` (GET), `/api/zernio/webhook` (POST, idempotent), `/api/zernio/consent-check` (POST)
- [x] Publishing Queue (idempotent via Idempotency-Key, Duplikatschutz, Retry max 3, Kapazitätsfehler-Pause)
- [x] Captions & Hashtags (regelbasiert + optional OpenRouter nur `:free`, Validierung gegen Clickbait/erfundene Zahlen)
- [x] Fehlerbehandlung (Retry, Kapazitätsfehler-Erkennung, Endgültig-festgelegt nach 3 Versuchen)

## Phase 8 – Performance
- [x] `performance.js`: storePerformance, getClipPerformance, getAllPerformance, getPerformanceByStreamer, getHypeVsPerformance
- [x] `scoring_versions`-Tabelle: Modellversionierung (manuell, kein automatisches Training)
- [x] `/api/performance/*` Endpunkte (store, clip, all, streamer, hype-vs-performance)
- [x] `/api/scoring/*` Endpunkte (version, versions)
- [x] 5 Performance-Tests

## Phase 9 – Automatisierung
- [x] `scripts/orchestrator.mjs`: tägliche Pipeline (Streamer → Chat → Hype → Clip → QC → Publish → Performance)
- [x] `scripts/cost_monitor.mjs`: Kontingent-Überwachung, Warnung bei 75%, Pause bei 95%
- [x] Worker-Endpunkte: /api/cron, /api/chat/collect, /api/plan-clips, /api/qc/run-all
- [x] `.github/workflows/daily.yml`: täglicher Cron (19:00 Europe/Berlin)
- [x] `.github/workflows/chat_collector.yml`: Chat-Collector alle 5 Min (Nutzer muss anlegen)
- [x] Kostenkontrolle: Pausierung + Dashboard-Warnung bei Überschreitung
