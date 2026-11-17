# Roadmap – GTA Clipping Platform

## Phase 0 – Machbarkeitsprüfung ✅

- [x] Anforderungen analysieren
- [x] Cloud-Architektur recherchieren
- [x] Kostenlose Anbieter vergleichen
- [x] Aktuelle Limits prüfen
- [x] Zernio prüfen
- [x] GitHub Actions prüfen
- [x] Videozugriff prüfen
- [x] Rechte- und Plattformfragen dokumentieren
- [x] Technische Risiken identifizieren
- [x] Machbarkeitsbericht erstellen (`docs/PHASE0_FEASIBILITY.md`)

**Ergebnis:** Machbar mit kostenlosem Stack. Einschränkungen dokumentiert.

---

## Phase 1 – Projektgrundlage

- [ ] GitHub Repository anlegen (privat)
- [ ] Projektstruktur definieren (`src/`, `config/`, `scripts/`, `tests/`, `docs/`)
- [ ] Konfiguration für GitHub Actions, Cloudflare, Supabase, Twitch, Zernio
- [ ] Secrets-Konzept (GitHub Secrets, Umgebungsvariablen)
- [ ] Datenbank-Schema (Supabase + D1): Users, Streamers, Platforms, Sessions, Chat, Events, Clips, Permissions, Jobs, Metrics
- [ ] Cloud-Deployment (Cloudflare Pages, Workers, GitHub Actions)
- [ ] Dashboard-Grundgerüst (Cloudflare Pages, responsiv, dunkel)
- [ ] Anmeldung (Supabase Auth, JWT)
- [ ] Logging (GitHub Actions Logs, Cloudflare Workers Logs)

**Abschluss:** Dashboard erreichbar, Anmeldung funktioniert, Logging aktiv.

---

## Phase 2 – Streamer-Monitoring

- [ ] Twitch-Anbindung (Helix API, OAuth, App-Token)
- [ ] Stream-Erkennung (online/offline, Kategorie, GTA-Erkennung)
- [ ] Chat-Erfassung (EventSub WebSocket, Nachricht + Zeitstempel)
- [ ] Streamer-Verwaltung (Dashboard: hinzufügen, entfernen, priorisieren)
- [ ] GTA-Aktivität dokumentieren (Sessions, Zeitfenster)

**Abschluss:** 5 Start-Streamer überwacht, GTA-Erkennung aktiv, Chatdaten gespeichert.

---

## Phase 3 – Hype-Erkennung

- [ ] Chat-Analyse (Metriken: Nachrichten/Sek, unique User, Emotes, Keywords)
- [ ] Spam-Erkennung (identische Nachrichten, Bot-Muster, Emote-Spam)
- [ ] Hype-Scoring (0-100, Gewichtung: Chat 30%, Reaktionen 20%, Sprache 20%, Audio 15%, Visuell 15%)
- [ ] Ereigniserkennung (Hype-Momente mit Zeitstempel)
- [ ] Synchronisierung (Chat ↔ Video, Verzögerung, Puffer)

**Abschluss:** Hype-Momente zuverlässig erkannt, Scores gespeichert.

---

## Phase 4 – Videoverarbeitung

- [ ] Autorisierte Videoquellen (Streamer-Dateien, freigegebene VODs)
- [ ] Videoanalyse (Szenenerkennung, Bewegung, Gesicht, Spielgeschehen)
- [ ] Audioanalyse (Schreien, Lachen, Lautstärke, Stille)
- [ ] Ereigniszuordnung (Chat, Audio, Video synchronisieren)
- [ ] Clip-Erstellung (FFmpeg, Kontext ±5s, Anfang/Höhepunkt/Ende)
- [ ] Duplikaterkennung (Perceptual Hash, Audio-Fingerprint, Zeitstempel)

**Abschluss:** Clip-Kandidaten automatisch erstellt, Duplikate erkannt.

---

## Phase 5 – KI-Bearbeitung

- [ ] Spracherkennung (Whisper, deutsche Transkription, Zeitstempel)
- [ ] Untertitel (wortgenau, mehrere Stile, Safe Zone)
- [ ] Face-Tracking (OpenCV, MediaPipe)
- [ ] Reframing (intelligentes Cropping, 9:16)
- [ ] Dynamische Zooms (je nach Ereignistyp)
- [ ] 9:16-Rendering (1080×1920, H.264, TikTok-kompatibel)

**Abschluss:** Professionelle Clips mit Untertiteln, Reframing, Zooms.

---

## Phase 6 – Qualitätskontrolle

- [ ] Videoqualität (Auflösung, Seitenverhältnis, Schwarze Bereiche)
- [ ] Audioqualität (Lautstärke, Rauschen, Stille)
- [ ] Untertitelprüfung (Synchronisation, Lesbarkeit, Zeichensetzung)
- [ ] Formatprüfung (MP4, H.264, Länge, Dateigröße)
- [ ] Fehlerbehandlung (erneut verarbeiten oder aussortieren)

**Abschluss:** Kein Clip ohne Qualitätskontrolle veröffentlicht.

---

## Phase 7 – Zernio

- [ ] Zernio-API-Anbindung (Auth, Media Upload, Posts, Webhooks)
- [ ] API-Schlüssel (GitHub Secret ZERNIO_API_KEY)
- [ ] Media Upload (Presigned URL, 5GB-Limit, 1h-Gültigkeit)
- [ ] Publishing Queue (idempotent, Duplikatschutz)
- [ ] Captions & Hashtags (KI-generiert, deutsch, kein Clickbait)
- [ ] Statuskontrolle (Post-Status, Webhook-Empfang)
- [ ] Fehlerbehandlung (Retry, Rate-Limit, Kapazitätsfehler)

**Abschluss:** Clips werden über Zernio veröffentlicht (Modus A: Draft, Modus B: Auto).

---

## Phase 8 – Performance

- [ ] Statistiken (Views, Likes, Kommentare, Shares, Wiedergabedauer)
- [ ] Performance-Auswertung (Streamer, Ereignisse, Clip-Längen, Hooks)
- [ ] Streamer-Vergleich (GTA-Aktivität, Clip-Qualität)
- [ ] Clip-Analyse (Hype-Score vs. tatsächliche Performance)
- [ ] Scoring-Optimierung (Gewichtung anpassbar, Tests vor Änderungen)

**Abschluss:** Datengetriebene Optimierung des Scoring-Modells.

---

## Phase 9 – Automatisierung

- [ ] Scheduler (Cloudflare Cron, GitHub Actions)
- [ ] Ereignisbasierte Jobs (Queues, Webhooks)
- [ ] Automatische Wiederaufnahme (fehlgeschlagene Jobs)
- [ ] Kostenkontrolle (Kontingente überwachen, Warnungen)
- [ ] Automatischer Betrieb (Modus A/B, jederzeit deaktivierbar)
- [ ] Monitoring (Logs, Dashboard, Fehlererkennung)

**Abschluss:** Plattform läuft autonom, Kosten kontrolliert, Rechte geprüft.
