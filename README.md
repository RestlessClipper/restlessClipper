# GTA Clipping Platform

Vollständig cloudbasierte KI-Plattform zur Überwachung deutscher GTA-Streamer, Erkennung von Hype-Momenten und automatisierter Veröffentlichung von TikTok-Clips über Zernio.

## Vision

Eine möglichst autonome, dauerhaft kostenlose Plattform, die deutsche Gaming-Streamer überwacht, interessante GTA-Momente erkennt, professionelle TikTok-Clips erstellt und diese über Zernio veröffentlicht.

## Kernprinzipien

1. **Keine lokale Verarbeitung** – alles in der Cloud
2. **Dauerhaft kostenlos** – keine versteckten Kosten, keine automatischen Upgrades
3. **Rechtlich zulässig** – nur autorisierte Videoquellen, dokumentierte Rechte
4. **Zernio exklusiv** – kein alternativer Publishing-Anbieter
5. **Kostenlose KI-Modelle** – OpenRouter `:free`-Modelle

## Architektur

- **Scheduler:** GitHub Actions (Cron + Event-getrieben)
- **API:** Cloudflare Workers
- **Datenbank:** Cloudflare D1 + Supabase
- **Speicher:** Cloudflare R2
- **Frontend:** Cloudflare Pages
- **KI:** OpenRouter (kostenlose Modelle)
- **Publishing:** Zernio API

Siehe `ARCHITECTURE.md` für Details.

## Phasen

| Phase | Status | Beschreibung |
|-------|--------|--------------|
| 0 | ✅ | Machbarkeitsanalyse |
| 1 | 🔄 | Projektgrundlage |
| 2 | ⬜ | Streamer-Monitoring |
| 3 | ⬜ | Hype-Erkennung |
| 4 | ⬜ | Videoverarbeitung |
| 5 | ⬜ | KI-Bearbeitung |
| 6 | ⬜ | Qualitätskontrolle |
| 7 | ⬜ | Zernio |
| 8 | ⬜ | Performance |
| 9 | ⬜ | Automatisierung |

Siehe `ROADMAP.md` für Details.

## Dokumentation

- `PROJECT_STATUS.md` – Aktueller Status
- `ARCHITECTURE.md` – Architektur
- `ROADMAP.md` – Entwicklungsplan
- `DECISIONS.md` – Architekturentscheidungen
- `COSTS_AND_LIMITS.md` – Kosten und Limits
- `TEST_REPORT.md` – Testergebnisse
- `CHANGELOG.md` – Änderungen
- `docs/PHASE0_FEASIBILITY.md` – Machbarkeitsbericht

## Setup

*(Wird in Phase 1 dokumentiert)*

## Lizenz

*(Wird in Phase 1 festgelegt)*
