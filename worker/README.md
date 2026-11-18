# Worker – GTA Clipping API

Cloudflare Worker als API-Backend.

## Endpunkte (MVP)
- `GET /api/health` – Gesundheitscheck
- `GET /api/streamers` – Streamer-Liste mit Rechte-Status
- `POST /api/streamers` – Streamer anlegen/aktualisieren
- `GET /api/sessions` – Stream-Sessions
- `GET /api/events` – Erkannte Events
- `POST /api/events` – Event anlegen (Prüft Rechte + Duplikat)
- `GET /api/clips` – Clips
- `GET /api/rights` – Berechtigungen
- `GET /api/publish` – Publishing-Jobs
- `POST /api/publish` – Job anlegen (Prüft Rechte)
- `GET /api/stats` – Statistiken + Kosten
- `GET /api/settings` – Einstellungen

## Cron
- Alle 5 Minuten: Streamer-Status prüfen (Phase 2 füllt Logik)

## Sicherheit
- Secrets nur via `wrangler secret put`
- Rechte-Prüfung vor jeder Verarbeitung/Veröffentlichung
- Duplikatschutz via Zeitfenster + pHash
