# Projektstatus – GTA Clipping Platform

**Stand:** 2026-11-17  
**Phase:** 0 – Machbarkeitsanalyse (abgeschlossen, committed: `f5a24cf`)

## Fertige Funktionen

- [x] Anforderungen analysiert (MASTERPROMPT)
- [x] Cloud-Architektur recherchiert (GitHub, Cloudflare, Supabase)
- [x] Kostenlose Anbieter verglichen (Kostenübersicht erstellt)
- [x] Aktuelle Limits geprüft (GitHub Actions, Cloudflare, Supabase, Zernio, Twitch)
- [x] Zernio-API dokumentiert (Media Upload, Create Post, TikTok Settings)
- [x] GitHub Actions-Kapazitäten geprüft (Cron, Runner-Minuten, Secrets)
- [x] Videozugriff-Rechte dokumentiert (nur autorisierte Quellen)
- [x] Rechte- und Plattformfragen dokumentiert (Berechtigungssystem, DSGVO)
- [x] Technische Risiken identifiziert (Laufzeit, CPU, Inaktivität)
- [x] Open-Source-Referenzen analysiert (PeakCut, SharkyClips, Auto Video Editor, Stream Clipper, auto-editor)
- [x] Entscheidungsmatrix erstellt (Direkt integrieren / Module / Referenz / Nicht verwenden)
- [x] Entwicklungsplan erstellt (Phasen 0-9)
- [x] Benötigte Zugangsdaten dokumentiert
- [x] 4 Referenz-Clips geladen (3× YouTube/TikTok, 1× TikTok GTA-V) und analysiert
- [x] Whisper-Transkription (deutsch) + Kontaktbögen + Stilanalyse (`referenzen/STILANALYSE.md`)

## Offene Aufgaben

- [ ] Nutzerbestätigung für Entscheidungspunkte (Zernio-Tarif, Workers CPU, Supabase Aktivierung)
- [ ] Phase 1: Projektgrundlage (Repository, Struktur, Konfiguration, Secrets, DB, Deployment, Dashboard, Auth, Logging)

## Bekannte Fehler

Keine (Phase 0, noch keine Implementierung).

## Technische Entscheidungen

- **Stack:** GitHub Actions + Cloudflare (Workers, D1, R2, Pages) + Supabase + OpenRouter + Zernio
- **Architektur:** Vollständig cloudbasiert, kein lokaler PC
- **KI:** Nur kostenlose OpenRouter-Modelle
- **Publishing:** Nur Zernio (kein alternativer Anbieter)
- **Rechte:** Berechtigungssystem pro Streamer (nicht öffentlich = keine Verarbeitung)

## Kosten und Limits

Siehe `COSTS_AND_LIMITS.md`. Alle Dienste kostenlos innerhalb der Kontingente. Bei Überschreitung: Pausierung + Dashboard-Warnung.

## Aktuelle API-Versionen

- **Zernio:** v1 (Media Presign, Posts, Webhooks)
- **Twitch Helix:** aktuell (Streams, EventSub, Chat)
- **OpenRouter:** aktuell (kostenlose Modelle)
- **Supabase:** aktuell (PostgreSQL, Auth)

## Erforderliche Zugangsdaten

| Dienst | Art | Status |
|--------|-----|--------|
| GitHub | Repository (privat) | Offen |
| Cloudflare | Account, API-Token | Offen |
| Supabase | Projekt, API-Key | Offen |
| Twitch | Client ID, Client Secret | Offen |
| OpenRouter | API-Key | Offen |
| Zernio | API-Key | Offen (Nutzer trägt selbst ein) |

## Deployment-Schritte

Siehe `docs/DEPLOYMENT.md` (wird in Phase 1 erstellt).

## Nächste Phase

**Phase 1:** Projektgrundlage legen (Repository, Struktur, Konfiguration, Secrets-Konzept, Datenbank, Cloud-Deployment, Dashboard-Grundgerüst, Anmeldung, Logging).
