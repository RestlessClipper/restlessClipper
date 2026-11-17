# Phase 0 – Machbarkeitsanalyse (2026-11-17)

## 1. Kernfragen

### Kann die Plattform ohne meinen PC dauerhaft laufen?
**Ja, mit Einschränkungen.** Die Architektur nutzt ausschließlich Cloud-Dienste:
- GitHub Actions für geplante Jobs (Streamer-Prüfungen, Chat-Analyse, Clip-Verarbeitung)
- Cloudflare Workers für API-Endpunkte, Webhooks, Scheduler
- Cloudflare D1 für Metadaten, R2 für temporäre Videoverarbeitung
- Supabase für Authentifizierung und erweiterte Datenhaltung

**Einschränkung:** GitHub Actions sind kein 24/7-Dienst. Die maximale Job-Laufzeit beträgt 6 Stunden. Für dauerhafte Überwachung (z.B. Livestream-Erkennung) müssen kurze, regelmäßige Cron-Jobs eingesetzt werden (z.B. alle 5 Minuten prüfen).

### Welche Aufgaben können GitHub Actions übernehmen?
- Regelmäßige Streamer-Prüfungen (Twitch-API-Abfragen)
- Chat-Analyse und Hype-Erkennung (bei Events)
- Kurze Videoverarbeitungsjobs (Szenenerkennung, Clip-Zuschnitt)
- Automatische Tests
- Deployment des Dashboards
- Wiederherstellung unterbrochener Jobs

**Nicht geeignet:** Dauerhafte Verbindungen, Echtzeit-Streaming, rechenintensive KI-Inferenz (außer sehr kleine Modelle).

### Welche Aufgaben benötigen einen dauerhaft laufenden Dienst?
- Echtzeit-Chat-Erfassung (Twitch EventSub über WebSocket)
- Dauerhafte Videoaufzeichnung (falls erforderlich)
- Kontinuierliche Sprachübersetzung

**Lösung:** Cloudflare Workers mit Cron Triggers für regelmäßige Abfragen, Queues für asynchrone Verarbeitung.

### Wie kann Videoverarbeitung kostenlos in der Cloud stattfinden?
- GitHub Actions mit Ubuntu-Runnern (kostenlos für öffentliche Repos, 2000 Min/Monat für private)
- Cloudflare Workers für leichte Vorverarbeitung (nicht für Video!)
- FFmpeg in Kombination mit OpenCV auf GitHub-Runnern
- Whisper-Modelle für Audio-Transkription (kostenlos, aber rechenintensiv; hier: nur bei Bedarf, nicht permanent)

### Welche kostenlosen Modelle sind tatsächlich nutzbar?
OpenRouter bietet kostenlose Modelle für Entwicklungszwecke:
- `openrouter/auto` (automatische Auswahl kostenloser Modelle)
- `meta-llama/llama-3.3-70b-instruct:free`
- `deepseek/deepseek-chat-v3.1:free`
- `google/gemini-2.0-flash-exp:free`
- `qwen/qwen3-coder:free`
- `mistralai/mistral-small-3.1-24b-instruct:free`

Rate Limits: 30 Anfragen/Minute, 60.000 Tokens/Minute, 1.000.000 Tokens/Tag.

### Wie werden Videos sicher und ohne zusätzlichen kostenpflichtigen Speicher zu Zernio übertragen?
1. Clip wird in GitHub Actions erstellt
2. Zernio stellt über `POST /v1/media/presign` einen Presigned Upload-Link bereit
3. GitHub Actions lädt das Video direkt in den Zernio-Speicher hoch (PUT)
4. Die zurückgegebene `publicUrl` wird für den Post verwendet
5. Zernio übernimmt die Veröffentlichung

**Kein zusätzlicher Speicher erforderlich.**

### Welche Funktionen sind im kostenlosen Zernio-Tarif verfügbar?
- Erste 2 verbundene Konten kostenlos ($12 monatliches Guthaben)
- Unbegrenzte Posts
- TikTok Business App: unbegrenzte Kapazität, nur öffentliche Videos
- TikTok Developer App: geteilte Kapazität, Creator Inbox Drafts möglich
- API-Zugang, Webhooks, Analytics

**Kostenfalle:** Ab dem 3. Konto fallen $6/Monat an. Für MVP: 1 Konto ausreichend.

### Welche Grenzen verhindern einen vollständig autonomen Betrieb?
- GitHub Actions: 2000 Min/Monat (privat), keine Dauerläufe
- Cloudflare Workers: 100.000 Anfragen/Tag, 10ms CPU pro Aufruf
- Supabase: 500 MB Speicher, Pausierung nach 7 Tagen Inaktivität
- Twitch API: 800 Punkte/Minute (reicht für regelmäßige Abfragen)
- Zernio: 15 Videos pro 24h (Business App), keine automatische Rechteerkennung

## 2. Architektur-Entscheidung

**MVP-Stack:**
- **Monitoring:** GitHub Actions (Cron alle 5 Min) → Twitch Helix API
- **Chat-Erfassung:** Twitch EventSub über WebSocket (Cloudflare Worker als Endpunkt)
- **Datenhaltung:** Cloudflare D1 (Metadaten) + Supabase (Auth, erweiterte Daten)
- **Verarbeitung:** GitHub Actions (FFmpeg, OpenCV, Whisper bei Bedarf)
- **Speicher:** Cloudflare R2 (temporäre Videoverarbeitung)
- **Publishing:** Zernio API (Presigned Upload + Post)
- **Dashboard:** Cloudflare Pages (statisches Frontend + Workers API)
- **KI:** OpenRouter (kostenlose Modelle für Caption, Hashtags, Scoring)

**Reine Cloud-Architektur, kein lokaler PC erforderlich.**

## 3. Rechtliche Hinweise

- **Videozugriff:** Das System darf nur autorisierte Videquellen verarbeiten (vom Streamer bereitgestellte Dateien, ausdrücklich freigegebene VODs).
- **Chatdaten:** Öffentliche Chatdaten sind technisch zugänglich, aber die Verarbeitung personenbezogener Daten erfordert Datenschutzkonformität (DSGVO).
- **Rechte:** Jeder Streamer benötigt einen dokumentierten Berechtigungsstatus. Ohne Erlaubnis: keine Verarbeitung, keine Veröffentlichung.
- **TikTok:** Zustimmungen (`content_preview_confirmed`, `express_consent_given`) müssen vom Kontoinhaber erteilt werden, nicht vom System.

## 4. Nächste Schritte

Phase 1: Projektgrundlage (Repository, Struktur, Konfiguration, Secrets-Konzept, Datenbank, Deployment, Dashboard-Grundgerüst, Anmeldung, Logging).
