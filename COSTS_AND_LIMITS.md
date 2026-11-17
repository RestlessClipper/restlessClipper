# Kosten und Limits – GTA Clipping Platform

**Stand:** 2026-11-17  
**Prinzip:** Dauerhaft kostenlos, keine versteckten Kosten, keine automatischen Upgrades.

---

## 1. GitHub

| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Repository | Privat, kostenlos | Unbegrenzt |
| Actions (Linux) | 2000 Min/Monat | $12 Guthaben |
| Job-Laufzeit | 6 Stunden | Max. pro Job |
| Speicher | 500 MB | Pro Repository |
| Artifacts | 500 MB | Pro Repository |
| API-Requests | 1000/h | Pro Token |
| Inaktivität | Keine Pause | – |

**Kostenfalle:** Überschreitung der 2000 Min → Pay-as-you-go ($0.008/Min).  
**Maßnahme:** Budget-Limit in GitHub auf $0 setzen → Jobs stoppen bei Überschreitung.

---

## 2. Cloudflare

### Workers
| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Anfragen | 100.000/Tag | Pro Account |
| CPU-Zeit | 10 ms/Invocation | – |
| Speicher | 128 MB | Pro Worker |
| Subrequests | 50/Request | Interne Services |
| Worker-Anzahl | 100 | Pro Account |

**Kostenfalle:** CPU-intensive Aufgaben (Video, KI) nicht möglich.  
**Maßnahme:** Nur API-Routing, Webhooks, Cron. Keine Verarbeitung.

### D1 (Datenbank)
| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Speicher | 5 GB | Pro Account |
| Zeilen | 5 Mio | Pro DB |
| Leseoperationen | 5 Mio/Tag | – |
| Schreiboperationen | 100.000/Tag | – |
| Zeitreise | 7 Tage | – |

**Kostenfalle:** Überschreitung der Operationen.  
**Maßnahme:** Caching, Batch-Operations, alte Daten löschen.

### R2 (Speicher)
| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Speicher | 10 GB/Monat | – |
| Class A (Schreiben) | 1 Mio/Monat | – |
| Class B (Lesen) | 10 Mio/Monat | – |
| Egress | Kostenlos | – |

**Kostenfalle:** Große Videodateien schnell >10 GB.  
**Maßnahme:** Automatische Löschung nach Verarbeitung, nur Metadaten persistent.

### Pages
| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Builds | 500/Monat | 1 gleichzeitig |
| Dateien | 20.000 | Pro Projekt |
| Einzeldatei | 25 MiB | – |

---

## 3. Supabase

| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Datenbank | 500 MB | Shared CPU, 500 MB RAM |
| Speicher | 1 GB | File Uploads, max. 50 MB/Datei |
| Egress | 5 GB/Monat | – |
| MAU | 50.000/Monat | – |
| Edge Functions | 500.000/Monat | – |
| Aktive Projekte | 2 | Pro Account |
| Inaktivität | Pause nach 7 Tagen | – |

**Kostenfalle:** Pausierung nach 7 Tagen Inaktivität → Ausfallzeit.  
**Maßnahme:** Regelmäßige Cron-Abfrage (z.B. alle 3 Tage) hält Projekt wach.

---

## 4. OpenRouter

| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Kostenlose Modelle | Llama, DeepSeek, Gemini, Qwen, Mistral | – |
| Anfragen | 30/Minute | – |
| Tokens | 60.000/Minute, 1 Mio/Tag | – |

**Kostenfalle:** Kostenpflichtige Modelle nicht verwenden.  
**Maßnahme:** Nur `:free`-Modelle, `openrouter/auto` mit Kostenprüfung.

---

## 5. Twitch

| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Helix API | 800 Punkte/Minute | 1 Punkt/Request |
| EventSub | Kostenlos | WebSocket/HTTP |
| OAuth | Kostenlos | Token-Refresh erforderlich |

**Kostenfalle:** Rate-Limit bei zu häufigem Polling.  
**Maßnahme:** 5-Min-Intervall, Caching, Backoff bei 429.

---

## 6. Zernio

| Aspekt | Kostenloser Tarif | Limit |
|--------|-------------------|-------|
| Verbundene Konten | 2 kostenlos | $12 Guthaben |
| Posts | Unbegrenzt | – |
| Business App | 15 Videos/24h | Pro Konto |
| Developer App | Geteilte Kapazität | App-weit |
| Upload | 5 GB | Pro Datei |
| Presigned URL | 1 Stunde | Gültigkeit |

**Kostenfalle:** Ab 3. Konto $6/Monat.  
**Maßnahme:** 1 Konto für MVP, Business App bevorzugt.

---

## 7. Videozugriff

| Quelle | Kosten | Legal |
|--------|--------|-------|
| Streamer-Dateien | Kostenlos | Mit Erlaubnis |
| Autorisierte Feeds | Kostenlos | Mit Erlaubnis |
| Freigegebene VODs | Kostenlos | Mit Erlaubnis |
| Öffentliche Streams | Kostenlos | **Nicht** ohne Erlaubnis |

**Prinzip:** Nur autorisierte Quellen verarbeiten.

---

## 8. Zusammenfassung

| Dienst | Monatliche Kosten | Kontingent | Risikofaktor |
|--------|-------------------|------------|--------------|
| GitHub | $0 | 2000 Min | Runner-Minuten |
| Cloudflare | $0 | 100k Req/Tag | CPU-Limit |
| Supabase | $0 | 500 MB | Inaktivitätspause |
| OpenRouter | $0 | 30 Req/Min | Token-Limit |
| Twitch | $0 | 800 Punkte/Min | Rate-Limit |
| Zernio | $0 | 2 Konten | Kapazität (Developer App) |

**Gesamtkosten:** $0/Monat (bei Einhaltung der Kontingente).

**Pausierungsregel:** Bei Limitüberschreitung: Job pausiert, Dashboard-Warnung, Nutzerinfo. Keine automatische Kostenverursachung.
