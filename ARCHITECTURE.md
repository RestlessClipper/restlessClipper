# Architektur – GTA Clipping Platform

## Überblick

Vollständig cloudbasierte Plattform zur Überwachung deutscher GTA-Streamer, Erkennung von Hype-Momenten und automatisierter Veröffentlichung von TikTok-Clips über Zernio.

**Kernprinzip:** Kein lokaler PC erforderlich. Alle Verarbeitungsschritte laufen in der Cloud.

## Komponenten

```
┌─────────────────────────────────────────────────────────────────┐
│                        DASHBOARD (Frontend)                      │
│                   Cloudflare Pages (statisch)                    │
│                  React / Vanilla JS + CSS                        │
└───────────────────────────┬─────────────────────────────────────┘
                            │ HTTPS
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                      API-LAYER (Cloudflare Workers)              │
│  - REST-API für Dashboard                                       │
│  - Webhook-Endpunkte (Twitch EventSub, Zernio)                  │
│  - Authentifizierung (Supabase Auth / JWT)                      │
│  - Cron Triggers für Scheduler                                  │
└───────────────────────────┬─────────────────────────────────────┘
                            │
        ┌───────────────────┼───────────────────┐
        ▼                   ▼                   ▼
┌───────────────┐  ┌───────────────┐  ┌──────────────────────┐
│  Cloudflare   │  │   Supabase    │  │   Cloudflare R2      │
│   D1 (DB)     │  │  (Auth + DB)  │  │  (Temp. Videoverarb.) │
│  Metadaten    │  │  Users, Clips │  │  Verarbeitung, Upload│
└───────────────┘  └───────────────┘  └──────────────────────┘
        │                   │                   │
        └───────────────────┼───────────────────┘
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                    VERARBEITUNG (GitHub Actions)                 │
│  - Streamer-Monitoring (Cron: alle 5 Min)                       │
│  - Chat-Analyse & Hype-Erkennung                                │
│  - Videoverarbeitung (FFmpeg, OpenCV, Whisper)                  │
│  - Clip-Erstellung, Untertitel, Qualitätskontrolle              │
│  - Upload zu Zernio (Presigned URL)                             │
└───────────────────────────┬─────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                    EXTERNE DIENSTE                               │
│  - Twitch Helix API (Streams, Chat, EventSub)                   │
│  - OpenRouter API (KI: Captions, Scoring, Transkription)        │
│  - Zernio API (TikTok Publishing, Media Upload)                 │
│  - YouTube Data API (perspektivisch)                            │
└─────────────────────────────────────────────────────────────────┘
```

## Datenfluss

### 1. Streamer-Monitoring
```
GitHub Actions (Cron 5 Min)
  → Twitch Helix API (Get Streams)
  → Prüfe: Online? GTA-Kategorie? Zuschauerzahl?
  → Speichere Status in D1
  → Bei Veränderung: Event an Workers Queue
```

### 2. Chat-Erfassung
```
Twitch EventSub (WebSocket)
  → Cloudflare Worker (Endpunkt)
  → Validierung, Entspamming
  → Speichere Nachricht + Zeitstempel in D1
  → Bei Hype-Muster: Trigger Verarbeitungs-Job
```

### 3. Hype-Erkennung
```
GitHub Actions (Event-getrieben)
  → Lese Chat-Daten aus D1
  → Berechne Metriken (Nachrichten/Sek, unique User, Emotes, Keywords)
  → Spam-Erkennung (identische Nachrichten, Bot-Muster)
  → Hype-Score (0-100) nach Gewichtung
  → Speichere Event mit Zeitstempel
```

### 4. Videoverarbeitung
```
GitHub Actions (Event-getrieben, nur bei autorisierten Quellen)
  → Lade autorisiertes Video (VOD, Streamer-Datei)
  → Szenenerkennung (PySceneDetect)
  → Audioanalyse (Lautstärke, Sprechphasen, Whisper)
  → Synchronisation Chat ↔ Video (Zeitstempel)
  → Clip-Zuschnitt (FFmpeg, Kontext ±5s)
  → 9:16 Reframing (Face-Tracking, OpenCV)
  → Untertitel (wortgenau, Whisper-Timestamps)
  → Qualitätskontrolle (Format, Länge, Audio, Lesbarkeit)
  → Speichere temporär in R2
```

### 5. Veröffentlichung
```
GitHub Actions
  → Generiere Caption + Hashtags (OpenRouter)
  → Viralitäts-Score (OpenRouter oder regelbasiert)
  → Freigabe prüfen (Berechtigungsstatus, Score-Schwellenwert)
  → Zernio Media Presign (POST /v1/media/presign)
  → Upload Video (PUT Presigned URL)
  → Zernio Post erstellen (POST /v1/posts)
    - platform: tiktok
    - tiktokSettings: content_preview_confirmed, express_consent_given
    - isDraft: true (Modus A) oder publishNow: true (Modus B)
  → Speichere Post-Status in D1
```

### 6. Performance-Analyse
```
GitHub Actions (Cron täglich)
  → Zernio Analytics API
  → Lade Views, Likes, Kommentare, Shares
  → Speichere in D1
  → Vergleich Hype-Score vs. tatsächliche Performance
  → Optimiere Scoring-Gewichtung (manuell, nicht automatisch)
```

## Technologien

| Bereich | Technologie | Kosten | Limit |
|---------|-------------|--------|-------|
| Scheduler | GitHub Actions Cron | $0 | 2000 Min/Monat |
| API | Cloudflare Workers | $0 | 100k Req/Tag |
| DB (Metadaten) | Cloudflare D1 | $0 | 5 GB, 5M Reads/Tag |
| DB (Auth) | Supabase | $0 | 500 MB, Pausierung nach 7d |
| Storage | Cloudflare R2 | $0 | 10 GB |
| Frontend | Cloudflare Pages | $0 | 500 Builds/Monat |
| KI | OpenRouter (kostenlose Modelle) | $0 | 30 Req/Min |
| Video | FFmpeg, OpenCV, Whisper (CI) | $0 | Runner-Zeit |
| Publishing | Zernio API | $0 (2 Konten) | 15 Posts/24h |
| Monitoring | Twitch Helix API | $0 | 800 Punkte/Min |

## Sicherheit

- **Secrets:** GitHub Secrets (ZERNIO_API_KEY, TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET, OPENROUTER_API_KEY, SUPABASE_KEY)
- **Keine Secrets im Code oder Chat**
- **Authentifizierung:** Supabase Auth (JWT) für Dashboard-Zugang
- **Autorisierung:** Rollenbasiert (Admin, Editor, Viewer)
- **Idempotenz:** Idempotency-Key bei allen Zernio-Posts
- **Duplikatschutz:** Perceptual Hashing + Zeitstempelvergleich

## Skalierung

- Mehrere Streamer parallel: GitHub Actions Matrix-Strategy
- Mehrere Events parallel: Cloudflare Queues
- Bei Limitüberschreitung: Pausierung + Dashboard-Warnung

## Grenzen (kostenlos)

- Kein 24/7-Betrieb (Cron-basiert, min. 5-Min-Intervall)
- Keine permanente Videoaufzeichnung (nur autorisierte Quellen)
- Whisper-Transkription rechenintensiv (nur bei Hype-Events)
- 500 MB Supabase-Speicher (nur Metadaten, keine Videos)
- Zernio: 15 Posts/24h (Business App), geteilte Kapazität (Developer App)
