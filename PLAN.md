# Plan – GTA Clipping Platform

Aktuelle Phase: **Phase 1 – Projektgrundlage** (Phase 0 abgeschlossen)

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
- [ ] GitHub Repository anlegen (privat)
- [ ] Projektstruktur finalisieren (`src/`, `config/`, `scripts/`, `tests/`, `docs/`)
- [ ] Konfigurations-Schema (`config/`): Twitch, Supabase, D1, R2, OpenRouter, Zernio, Scoring-Gewichtungen
- [ ] Secrets-Konzept (GitHub Secrets, Umgebungsvariablen, `.env.example`)
- [ ] Datenbank-Schema (D1 + Supabase): Users, Streamers, Platforms, Sessions, ChatMessages, DetectedEvents, HypeScores, ClipCandidates, Clips, Subtitles, Captions, Permissions, PublishingJobs, ZernioPosts, PerformanceMetrics, ProcessingJobs, ErrorLogs, Settings, ResourceUsage
- [ ] Cloud-Deployment-Grundgerüst (Cloudflare Pages, Workers, GitHub Actions Workflow-Skeleton)
- [ ] Dashboard-Grundgerüst (Cloudflare Pages, dunkel, responsive, 6 Bereiche als Skelett)
- [ ] Anmeldung (Supabase Auth, JWT)
- [ ] Logging-Konzept (GitHub Actions Logs, Workers Logs, Error-Tabelle)

## Phase 2 – Streamer-Monitoring
- [ ] Twitch-Anbindung (Helix API, OAuth, App-Access-Token)
- [ ] Stream-Erkennung (online/offline, Kategorie, GTA-Erkennung)
- [ ] Chat-Erfassung (EventSub WebSocket, Nachricht + Zeitstempel)
- [ ] Streamer-Verwaltung (Dashboard: hinzufügen, entfernen, priorisieren)
- [ ] GTA-Aktivität dokumentieren (Sessions, Zeitfenster)

## Phase 3 – Hype-Erkennung
- [ ] Chat-Analyse (Metriken: Nachrichten/Sek, unique User, Emotes, Keywords)
- [ ] Spam-Erkennung (identische Nachrichten, Bot-Muster, Emote-Spam)
- [ ] Hype-Scoring (0–100, Gewichtung: Chat 30 %, Reaktionen 20 %, Sprache 20 %, Audio 15 %, Visuell 15 %)
- [ ] Ereigniserkennung (Hype-Momente mit Zeitstempel)
- [ ] Synchronisierung (Chat ↔ Video, Verzögerung, Puffer)

## Phase 4 – Videoverarbeitung
- [ ] Autorisierte Videoquellen (Streamer-Dateien, freigegebene VODs)
- [ ] Videoanalyse (Szenenerkennung, Bewegung, Gesicht, Spielgeschehen)
- [ ] Audioanalyse (Schreien, Lachen, Lautstärke, Stille)
- [ ] Ereigniszuordnung (Chat, Audio, Video synchronisieren)
- [ ] Clip-Erstellung (FFmpeg, Kontext ±5 s, Anfang/Höhepunkt/Ende)
- [ ] Duplikaterkennung (Perceptual Hash, Audio-Fingerprint, Zeitstempel)

## Phase 5 – KI-Bearbeitung
- [ ] Spracherkennung (Whisper, deutsche Transkription, Zeitstempel)
- [ ] Untertitel (wortgenau, mehrere Stile, Safe Zone)
- [ ] Face-Tracking (OpenCV, MediaPipe)
- [ ] Reframing (intelligentes Cropping, 9:16)
- [ ] Dynamische Zooms (je nach Ereignistyp)
- [ ] 9:16-Rendering (1080×1920, H.264, TikTok-kompatibel)

## Phase 6 – Qualitätskontrolle
- [ ] Videoqualität (Auflösung, Seitenverhältnis, Schwarze Bereiche)
- [ ] Audioqualität (Lautstärke, Rauschen, Stille)
- [ ] Untertitelprüfung (Synchronisation, Lesbarkeit, Zeichensetzung)
- [ ] Formatprüfung (MP4, H.264, Länge, Dateigröße)
- [ ] Fehlerbehandlung (erneut verarbeiten oder aussortieren)

## Phase 7 – Zernio
- [ ] Zernio-API-Anbindung (Auth, Media Upload, Posts, Webhooks)
- [ ] API-Schlüssel (GitHub Secret ZERNIO_API_KEY)
- [ ] Media Upload (Presigned URL, 5 GB-Limit, 1 h-Gültigkeit)
- [ ] Publishing Queue (idempotent, Duplikatschutz)
- [ ] Captions & Hashtags (KI-generiert, deutsch, kein Clickbait)
- [ ] Statuskontrolle (Post-Status, Webhook-Empfang)
- [ ] Fehlerbehandlung (Retry, Rate-Limit, Kapazitätsfehler)

## Phase 8 – Performance
- [ ] Statistiken (Views, Likes, Kommentare, Shares, Wiedergabedauer)
- [ ] Performance-Auswertung (Streamer, Ereignisse, Clip-Längen, Hooks)
- [ ] Streamer-Vergleich (GTA-Aktivität, Clip-Qualität)
- [ ] Clip-Analyse (Hype-Score vs. tatsächliche Performance)
- [ ] Scoring-Optimierung (Gewichtung anpassbar, Tests vor Änderungen)

## Phase 9 – Automatisierung
- [ ] Scheduler (Cloudflare Cron, GitHub Actions)
- [ ] Ereignisbasierte Jobs (Queues, Webhooks)
- [ ] Automatische Wiederaufnahme (fehlgeschlagene Jobs)
- [ ] Kostenkontrolle (Kontingente überwachen, Warnungen)
- [ ] Automatischer Betrieb (Modus A/B, jederzeit deaktivierbar)
- [ ] Monitoring (Logs, Dashboard, Fehlererkennung)
