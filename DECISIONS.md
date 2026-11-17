# Entscheidungen – GTA Clipping Platform

## D001 – Cloud-Anbieter (2026-11-17)

**Entscheidung:** GitHub Actions + Cloudflare + Supabase + OpenRouter + Zernio

**Begründung:**
- GitHub Actions: Kostenlose Runner-Minuten, ideal für geplante Jobs und Videoverarbeitung
- Cloudflare: Kostenlose Workers (API), D1 (DB), R2 (Storage), Pages (Hosting)
- Supabase: Kostenlose Auth + PostgreSQL, ideal für User-Management und Metadaten
- OpenRouter: Kostenlose Modelle für KI-Aufgaben (Captions, Scoring)
- Zernio: Verbindlich einziger Publishing-Anbieter (TikTok)

**Alternativen verworfen:**
- AWS/GCP/Azure: Kostenpflichtig, Kreditkarte erforderlich
- Heroku/Railway: Begrenzte kostenlose Kontingente, Inaktivitätskosten
- Eigenes Server-Hosting: Verletzt "keine lokale Verarbeitung"

---

## D002 – Videoverarbeitung in GitHub Actions (2026-11-17)

**Entscheidung:** FFmpeg, OpenCV, Whisper in GitHub Actions (Ubuntu-Runner)

**Begründung:**
- Kostenlose Runner-Minuten (2000/Monat privat)
- Ausreichend für kurze Clip-Verarbeitungsjobs (nicht permanent)
- Kein dauerhafter Server erforderlich

**Grenzen:**
- Max. 6 Stunden pro Job
- Kein GPU-Zugriff (CPU-Inferenz für Whisper, langsamer aber machbar)
- 2000 Min/Monat Kontingent (bei Überschreitung: Pausierung)

**Alternativen verworfen:**
- Cloudflare Workers: CPU-Limit (10ms), ungeeignet für Video
- Supabase Edge Functions: Gleiche Grenze
- Lokale Verarbeitung: Verboten (kein PC-Abhängigkeit)

---

## D003 – Chat-Erfassung via EventSub (2026-11-17)

**Entscheidung:** Twitch EventSub über WebSocket, Endpunkt in Cloudflare Workers

**Begründung:**
- Echtzeit-Chat ohne Polling
- Cloudflare Workers als kostenloser Webhook-Endpunkt
- WebSocket-Verbindung hält Events bereit

**Grenzen:**
- Worker CPU-Limit (10ms) → nur Weiterleitung, keine Verarbeitung
- Chat-Daten werden in D1 gespeichert, Analyse in GitHub Actions

**Alternativen verworfen:**
- Polling (Helix API): Rate-Limit (800 Punkte/Min), Verzögerung
- IRC: Veraltet, weniger Features

---

## D004 – Datenhaltung: D1 + Supabase (2026-11-17)

**Entscheidung:** Cloudflare D1 für Metadaten (Streamer, Sessions, Events, Clips), Supabase für Auth + erweiterte Daten

**Begründung:**
- D1: Serverlos, günstig, nahe bei Workers
- Supabase: Auth, Row-Level Security, relationale DB
- Kombination nutzt Stärken beider Dienste

**Grenzen:**
- D1: 5 GB, 5M Reads/Tag, 100k Writes/Tag
- Supabase: 500 MB, Pausierung nach 7 Tagen Inaktivität

**Maßnahmen:**
- Keine Videos in DB (nur Metadaten + R2-URLs)
- Regelmäßige Supabase-Abfragen via Cron (Aktivierung)
- Alte Daten archivieren/löschen (Aufbewahrungsfristen)

---

## D005 – KI-Modelle: OpenRouter kostenlos (2026-11-17)

**Entscheidung:** Ausschließlich kostenlose OpenRouter-Modelle

**Begründung:**
- Verbindliche Vorgabe: Keine kostenpflichtigen APIs
- OpenRouter bietet kostenlose Modelle (Llama, DeepSeek, Gemini, Qwen, Mistral)
- Rate-Limits (30 Req/Min) ausreichend für gelegentliche KI-Aufgaben

**Grenzen:**
- 30 Anfragen/Minute, 60.000 Tokens/Minute, 1.000.000 Tokens/Tag
- Keine GPU-Inferenz (nur API-Aufrufe)

**Maßnahmen:**
- KI nur für Captions, Hashtags, Scoring (nicht permanent)
- Bei Limitüberschreitung: Pausierung + Dashboard-Warnung
- Regelbasierte Fallbacks für kritische Funktionen

---

## D006 – Zernio als einziger Publisher (2026-11-17)

**Entscheidung:** Zernio API exklusiv für TikTok-Publishing

**Begründung:**
- Verbindliche Vorgabe des Nutzers
- Keine alternative TikTok-Integration erlaubt
- Bei Limitierung: Dokumentation + Nutzerinfo, keine eigenmächtige Alternative

**Grenzen:**
- 15 Posts/24h (Business App), geteilte Kapazität (Developer App)
- 5 GB Upload-Limit, 1h Presigned-URL-Gültigkeit
- Erforderliche Zustimmungen: content_preview_confirmed, express_consent_given

**Maßnahmen:**
- Modus A (Kontrollmodus): Manuelle Freigabe vor Veröffentlichung
- Modus B (Automatik): Nur bei dokumentierten Rechten
- Idempotency-Key für sichere Retries

---

## D007 – Rechte- und Berechtigungssystem (2026-11-17)

**Entscheidung:** Jeder Streamer hat eigenen Berechtigungsstatus

**Begründung:**
- Verbindliche Vorgabe: Keine Veröffentlichung ohne Rechte
- Öffentlicher Stream ≠ Zustimmung
- Automatische Veröffentlichung nur bei dokumentierten Rechten

**Status:**
- Nicht geprüft
- Anfrage offen
- Erlaubnis erteilt
- Erlaubnis abgelehnt
- Erlaubnis abgelaufen
- Verarbeitung erlaubt
- Veröffentlichung erlaubt

**Daten:**
- Art der Erlaubnis, Datum, Umfang, Plattformen, Zwecke, Gültigkeit, Nachweis

**Maßnahmen:**
- Automatische Veröffentlichung blockiert ohne Status "Veröffentlichung erlaubt"
- Rechte-Ablauf erinnert im Dashboard
- Keine Verarbeitung ohne "Verarbeitung erlaubt"

---

## D008 – Open-Source-Referenzen (2026-11-17)

**Entscheidung:** Keine direkte Integration, nur technische Referenz

| Projekt | Lizenz | Entscheidung | Begründung |
|---------|--------|--------------|------------|
| PeakCut | MIT | Referenz | Architektur-Ideen (Live-Clipping, Loudness + Chat + Transcript) |
| SharkyClips | MIT | Referenz | Feature-Ideen (Hype-Map, Chat-Spikes, OCR, Whisper) |
| Auto Video Editor | MIT | Referenz | Whisper-Integration, Sentence-Boundary-Cuts |
| Stream Clipper | MIT | Nicht verwenden | Pro-Only-Features, eingeschränkte kostenlose Version |
| auto-editor | Public Domain | Referenz | Loudness-Threshold-Logik |
| FFmpeg | LGPL | Direkt integrieren | Industriestandard für Videoverarbeitung |
| OpenCV | Apache 2.0 | Direkt integrieren | Face-Tracking, Reframing |
| Whisper | MIT | Direkt integrieren | Transkription (nur bei Events) |
| PySceneDetect | BSD-3 | Direkt integrieren | Szenenerkennung |

**Prinzip:** Eigene Implementierung, keine blinde Übernahme. Lizenzprüfung für alle Abhängigkeiten.

---

## D009 – Videozugriff nur autorisiert (2026-11-17)

**Entscheidung:** Keine Verarbeitung nicht-autorisierter Streams

**Begründung:**
- Rechtliche Vorgabe (Urheberrecht, Plattformbedingungen)
- Öffentliche Streams ≠ Erlaubnis zur Aufnahme/Verarbeitung
- Technisch möglich ≠ Rechtlich zulässig

**Bevorzugte Quellen:**
- Vom Streamer bereitgestellte Videodateien
- Autorisierte Video-Feeds
- Ausdrücklich freigegebene VODs

**Maßnahmen:**
- Ohne autorisierte Quelle: Nur Chatdaten + Ereigniszeitpunkte, kein Video
- System fragt nicht nach, sondern blockiert nicht-autorisierte Verarbeitung
- Dokumentation der Quelle für jeden Clip

---

## D010 – Kostenkontrolle und Pausierung (2026-11-17)

**Entscheidung:** Bei Limitüberschreitung: Pausierung + Dashboard-Warnung

**Begründung:**
- Verbindliche Vorgabe: Keine versteckten Kosten
- Keine automatische Upgrade-Aktivierung
- Transparente Kostenkontrolle

**Maßnahmen:**
- Kontingent-Überwachung (GitHub Minuten, Worker Requests, D1 Operations, R2 Speicher, Supabase, OpenRouter Tokens, Zernio Posts)
- Schwellenwerte konfigurierbar (Dashboard)
- Bei Überschreitung: Job pausiert, Meldung im Dashboard, Nutzerinfo
- Keine automatische Zahlung, keine Upgrade-Aktivierung

---

## D011 – Zwei Betriebsmodi (2026-11-17)

**Entscheidung:** Modus A (Kontrollmodus) Standard, Modus B (Automatik) optional

**Modus A:**
- Automatische Erkennung, Bearbeitung, Qualitätskontrolle
- Clips im Dashboard zur Freigabe
- Veröffentlichung erst nach manueller Freigabe

**Modus B:**
- Automatische Verarbeitung, Qualitätskontrolle, Veröffentlichung
- Nur für Streamer mit dokumentierten Rechten
- Jederzeit deaktivierbar

**Begründung:**
- Sicherheit vor Autonomie
- Rechtssicherheit (Rechte, Zustimmungen)
- Nutzerkontrolle jederzeit möglich

---

## D012 – Duplikaterkennung (2026-11-17)

**Entscheidung:** Multi-Layer-Duplikaterkennung

**Methoden:**
- Zeitstempelvergleich (gleiche Events, überlappende Clips)
- Perceptual Hashing (pHash, Bildähnlichkeit)
- Audio-Fingerprinting (Chromaprint, Audiodaten)
- Videosequenzvergleich (Frame-Hashes, Szenenvergleich)
- Cross-Streamer-Erkennung (gleiches Event bei mehreren Streamern)

**Begründung:**
- Verhindert Mehrfachverarbeitung und Mehrfachveröffentlichung
- Spart Kontingente (Runner-Minuten, Zernio-Posts)
- Qualitätssicherung (keine doppelten Clips)

**Maßnahmen:**
- Hash-DB in D1
- Überlappende Zeitfenster prüfen (±30s)
- Bereits veröffentlichte Events sperren
