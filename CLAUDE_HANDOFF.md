# Übergabe – GTA Clipping Platform

**Zuletzt aktualisiert:** 2026-12-17
**Zweck:** Diesen Text zuerst lesen, wenn die Arbeit in einem neuen Claude-Code-Chat fortgesetzt wird.

## Projekt auf einen Blick

- **Repository:** `RestlessClipper/restlessClipper`
- **Lokaler Pfad:** `C:\Users\lasem\OneDrive\Desktop\gta-clipping-platform`
- **Branch:** `main`
- **Zuletzt geprüfter Commit:** `6626e2d` – `Config: Rewinside Facecam-Region (unten rechts) aus Quellframe`
- **Git-Stand bei Erstellung dieser Übergabe:** sauber; `main` entsprach `origin/main`.
- **Projektziel:** Eine möglichst autonome Cloud-Pipeline für deutsche Gaming-/GTA-Clips: Streams und Chat-Momente erfassen, geeignete autorisierte Videoquellen zu Clips verarbeiten, vertikal gestalten und über die bestehende Infrastruktur für TikTok bereitstellen.

## Wichtig: Projektstatus und Dokumentation widersprechen sich

Die Dateien beschreiben nicht denselben Projektstand:

- `PLAN.md` nennt als aktuelle Phase weiterhin **Phase 1 – Projektgrundlage**. Darin ist Phase 1 nicht abgeschlossen, obwohl die Phasen 2–9 ausführlich implementiert erscheinen.
- `README.md`, `ROADMAP.md`, `PROJECT_STATUS.md`, `ARCHITECTURE.md`, `CHANGELOG.md` und `TEST_REPORT.md` enthalten weitgehend Planungs- bzw. ältere Statusangaben. Insbesondere Status- und Testberichte sind älter als die jüngste Implementierung.
- Die jüngsten Commits auf `main` (14.–15. Dezember 2026) ergänzen eine **separate tägliche Split-Clip-Edit-Pipeline**, die in diesen Statusdokumenten noch nicht korrekt abgebildet ist.

Behandle daher weder alte Status- oder Testzahlen noch die Behauptung, die vollständige tägliche Pipeline sei produktiv, als aktuell verifiziert. Lies den Code und die Workflows. Halte dich für Phasenarbeit an die Projektregel, nur die aktuelle Phase aus `PLAN.md` zu bearbeiten; kläre bzw. dokumentiere den Widerspruch, bevor du den Phasenplan eigenmächtig änderst.

## Ziele und verbindliche Leitplanken

- Pipeline und Kommunikation auf Deutsch; Zielpublikum sind deutschsprachige, neugierige Zuschauer:innen.
- Videoverarbeitung gemäß Nutzerpräferenz mit HyperFrames (HTML → MP4); keine anderen KI-Videotools. Die aktuelle Edit-Pipeline rendert direkt mit FFmpeg – das ist ein offener Widerspruch zur Vorgabe und muss vor einer Erweiterung geprüft werden.
- **Keine Claude-Aufrufe in der täglichen Pipeline.** Im aktuellen Edit-Skript kann OpenRouter optional eine kurze deutsche Headline erzeugen; bei fehlendem oder fehlschlagendem Dienst gibt es einen extraktiven Fallback.
- Keine Secrets im Chat, in Dateien oder in Logs. Zugangsdaten ausschließlich als Umgebungsvariable bzw. GitHub Secret. Der Nutzer trägt den Zernio-Key selbst ein.
- APIs nicht erraten: vor API-Änderungen die maßgebliche Anbieter-Dokumentation lesen. Keine echten API-/Deployment-Aufrufe ohne passenden Auftrag und sichere Secret-Handhabung.
- Nur Videoquellen verarbeiten, für die die nötige Berechtigung vorliegt. Ein öffentlicher Stream ist nicht automatisch eine Nutzungserlaubnis.
- Stilreferenzen sind Inspiration, keine Vorlage zum Kopieren. Keine fremden Logos, Markenfiguren, Donation-Ticker oder geschützte Musik übernehmen.
- Keine Migration blind erneut ausführen. Erst den aktuellen Datenbankzustand prüfen.
- Änderungen gezielt testen, relevante Dokumentation nachführen und – gemäß Projektregel – am Ende committen, danach anhalten und auf „weiter“ warten.

## Architektur und Funktionsbereiche

Der geplante Stack ist cloudbasiert:

- **GitHub Actions:** Zeitpläne und rechenintensivere Skripte
- **Cloudflare Workers:** REST-API und Integrationslogik
- **Cloudflare D1:** Metadaten, Stream-Sessions, Events, Clips und Jobs
- **Cloudflare R2:** temporäre bzw. gerenderte Medien
- **Cloudflare Pages:** Dashboard
- **Supabase:** Authentifizierung/zugehörige Kontodaten gemäß Architektur
- **Twitch Helix und anonymer IRC-Collector:** Streamstatus und Chatdaten
- **FFmpeg, Whisper/faster-whisper, OpenCV:** Clip- und Videoverarbeitung
- **Zernio:** TikTok-Upload/Publishing-Integration
- **OpenRouter:** optional und nur mit kostenlosen Modellen, z. B. für Textgenerierung

Im Worker und in Skripten sind laut Plan und vorhandenem Projektstand Funktionen für Twitch-Monitoring, Chat-Sammlung, Spam-/Hype-Erkennung, Rechte- und Duplikatprüfung, Clip-Planung, Audio-/Videoanalyse, Untertitel, Reframing, QC, Zernio-Queue, Performance-Metriken und Kostenkontrolle angelegt. Die dazugehörigen APIs, Tabellen und Tests sind über `worker/src/index.js`, `worker/src/lib/` und `db/` zu prüfen.

## Der jüngste Stand: tägliche Split-Clip-Bearbeitung

Der jüngste erkennbare Arbeitsstrang ist die automatische Bearbeitung geeigneter Split-Screen-Clips:

1. Workflow: `.github/workflows/edit_clips.yml`, Zeitplan täglich um **12:00 und 19:00 Berlin** (11:00 bzw. 18:00 UTC), außerdem manuell startbar. Manueller Input `clip_id` erlaubt einen gezielten Testlauf.
2. Workflow installiert FFmpeg und Python-Pakete (`faster-whisper`, Pillow, OpenCV headless, yt-dlp) und startet `scripts/daily_edit.py`.
3. Das Skript holt passende Clips über die Worker-API. Im normalen Lauf berücksichtigt es `split`-Clips mit Quelle, Mindestlänge (Workflow: 20 Sekunden), jüngeres Alter (Skriptstandard: 48 Stunden) und ein Lauf-Limit (Workflow: 2 Clips). Für manuelle `clip_id`-Läufe gelten andere Auswahlfilter.
4. Quelle wird mit `yt-dlp` geladen. Facecam-Geometrie wird, falls vorhanden, aus `config/facecam_boxes.json` verwendet; sonst versucht `scripts/detect_facecam.py` die Region zu finden und überspringt ungeeignete Fälle.
5. Es wird auf Deutsch mit Wortzeitstempeln transkribiert. `scripts/make_caption_pngs.py` erzeugt PNG-Overlays, unter anderem mit der gebündelten Schrift `fonts/Montserrat-ExtraBold.ttf`. Eine kurze Headline fasst den Clip zusammen.
6. `scripts/render_edited.py` rendert ein 1080×1920-Video mit Split-Layout (Facecam oben oder unten), Caption-Overlays, Ein-/Ausblenden und normalisiertem Audio.
7. Das gerenderte Video wird über einen Worker-Presign-Endpunkt hochgeladen; danach setzt ein Clip-PATCH den `storage_key` und Status `ready`.

Bekannte Layout-/Facecam-Konfigurationen im aktuellen `config/facecam_boxes.json`: xrohat, papaplatte, trymacs, montanablack88 und rewinside. Für Rewinside wurde zuletzt die Facecam-Region unten rechts aktualisiert. Der Code rundet `face_h` auf gerade Pixelwerte, damit `yuv420p`/FFmpeg nicht an ungeraden Höhen scheitert.

**Abgrenzung:** `edit_clips.yml` ist ein täglicher Edit-/Upload-Workflow. Aus dem Workflow allein folgt nicht, dass er einen TikTok-Post erstellt oder veröffentlicht. `daily.yml` ist im aktuellen Checkout weiterhin ein **Skeleton** mit einer Meldung, dass Phase 2–9 noch einzubauen seien. Verifiziere die tatsächlichen Endpunkte, weitere Workflows und Live-Konfiguration, bevor du behauptest, die gesamte tägliche Erkennung-bis-TikTok-Veröffentlichung laufe autonom.

## Stil- und Qualitätsanforderungen

Die Notizen in `referenzen/STILANALYSE.md` stammen aus vier untersuchten Clips; nur einer davon zeigt GTA-V. Nutze sie nur als allgemeine Stilreferenz:

- Hook ab Sekunde 0–2, sofort Bewegung plus starke Aussage/Frage/Überraschung; kein Logo-Intro.
- Regelmäßige visuelle Veränderung, keine unnötig statischen Abschnitte.
- Große, kontrastreiche und gut lesbare deutsche Texte; sichere TikTok-Zonen berücksichtigen.
- Die jüngste Edit-Pipeline nutzt wortbasierte, zeitgestempelte Caption-Overlays und eine zusammenfassende Headline.
- Audio gehört zum Clip und soll verständlich sowie gleichmäßig sein.
- Ende mit Loop-Bezug oder Kommentarfrage; Fakten müssen stimmen und eine Quelle haben.
- Nach jedem Render `npx hyperframes lint`, `ffprobe` (Format, Länge, Audiospur) und Einzelbilder (Anfang/Mitte/Ende) prüfen. Die aktuelle Edit-Pipeline umgeht HyperFrames und rendert direkt mit FFmpeg; vor ihrer Erweiterung HyperFrames-Dokumentation lesen und diese Abweichung gemäß Nutzerpräferenz beheben.

## Workflows und wichtige Skripte

- `.github/workflows/edit_clips.yml` – tägliche Split-Clip-Bearbeitung; der aktuell sichtbarste neue Workflow.
- `.github/workflows/chat_collector.yml` – Chat-Collector, laut früherer Übergabe alle fünf Minuten.
- `.github/workflows/daily.yml` – derzeit nur Skeleton; nicht mit der Edit-Pipeline verwechseln.
- `.github/workflows/render.yml`, `test.yml`, `ci.yml` – weitere Workflow-Dateien; Inhalt und aktive Nutzung bei Bedarf prüfen.
- `scripts/daily_edit.py` – Kandidatenauswahl und tägliche Edit-Orchestrierung.
- `scripts/detect_facecam.py` – Facecam-Erkennung.
- `scripts/make_caption_pngs.py` – Caption-/Headline-Overlays.
- `scripts/render_edited.py` – FFmpeg-Render für die jüngere Split-Edit-Pipeline.
- `scripts/render_clip.mjs`, `scripts/transcribe_clip.mjs`, `scripts/render_final.mjs` – ältere/andere Clip- und Render-Strecke.
- `scripts/orchestrator.mjs`, `scripts/cost_monitor.mjs`, `scripts/chat_collector.mjs` – geplante bzw. bestehende Pipeline-Bausteine; aktuelle Verwendung durch Workflows verifizieren.

## Datenbank und Migrationen

Die frühere Übergabe dokumentierte, dass die Remote-D1-Migrationen für `game_name`, `layout`, `source_url` und `facecam_box` am **12. Dezember 2026** angewendet und geprüft wurden. Insbesondere wurden `game_name`, `layout` (Default `split`) und `facecam_box` als vorhandene Spalten festgehalten.

- Die alte Übergabe warnte ausdrücklich davor, `db/add_clip_columns.sql` oder `db/add_source_url.sql` erneut auszuführen: `ALTER TABLE` würde wegen bereits vorhandener Spalten scheitern.
- Diese Remote-Datenbank wurde für diese Aktualisierung **nicht** abgefragt; der Vermerk ist Historie und kein aktueller Live-Nachweis.
- Vor jeder Datenbankänderung zuerst die Remote- und lokale Schemata/Spalten prüfen (z. B. gezieltes `PRAGMA table_info(clips)`), dann ausschließlich eine nötige Migration ausführen.
- `db/d1_schema.sql` ist das Schema für eine frische Datenbank, nicht automatisch ein sicherer Upgrade-Schritt für eine bereits befüllte Produktionsdatenbank.

## Secrets und externe Dienste

Im Repo dürfen nur Secret-Namen, nie ihre Werte stehen. Aus Workflows und Installationsdokumentation ergeben sich unter anderem:

- GitHub Actions: `WORKER_API_BASE`, `OPENROUTER_API_KEY`; weitere Workflows können `CLOUDFLARE_API_TOKEN`, Twitch-Zugangsdaten oder `ZERNIO_API_KEY` benötigen.
- Worker/Cloudflare: je nach aktivem Pfad unter anderem Twitch-, Supabase-, Zernio- und OpenRouter-Secrets.
- Ob eines dieser Secrets aktuell gesetzt, gültig oder mit einem Dienst verbunden ist, wurde hier **nicht** geprüft.
- Den Zernio-Key trägt der Nutzer selbst ein. Nicht im Chat nach dem Wert fragen oder ihn ausgeben.
- Vor echtem Publishing Einwilligungen, TikTok-Einstellungen, Draft-/Live-Modus, Rechtefreigabe und Idempotenz prüfen. Zernio nicht durch einen anderen Publisher ersetzen.

## Tests und Entwicklungsbefehle

Root-`package.json` enthält aktuell:

```powershell
npm test
npm run lint
```

Worker-spezifisch:

```powershell
cd worker
npm test
npm run lint
```

Die ältere Übergabe verzeichnete **112 bestandene Tests** und dass das Root-Testskript auf `worker/src/lib/*.test.js` zeigt. Diese Zahl wurde bei Aktualisierung dieser Übergabe nicht neu reproduziert und testet nicht automatisch die jüngste Python-/FFmpeg-Edit-Pipeline. Die Python-Abhängigkeiten werden im Workflow direkt installiert; prüfe vor neuen Tests die existierenden Fixtures und die tatsächlichen Skriptanforderungen.

Nützliche, nicht-destruktive Git-Befehle:

```powershell
git --no-pager status --short --branch
git --no-pager log -10 --oneline --decorate
git --no-pager diff
```

## Offene Prüfungen für den nächsten Chat

1. Zuerst Status, aktuellen Commit, aktive Branches und relevante Dateien selbst prüfen; diese Übergabe ist eine Orientierung, kein Ersatz für den Code.
2. `PLAN.md` gegen den tatsächlichen Code-/Workflow-Stand abgleichen. Der dortige Phasenmarker Phase 1 ist offensichtlich nicht mit den späteren Phasen-Checklisten und aktuellen Commits synchron. Vor Änderungen am Plan den tatsächlichen gewünschten Phasenstatus klären oder nur die Diskrepanz dokumentieren.
3. Prüfen, ob `edit_clips.yml` erfolgreich gelaufen ist und ob die API-URL sowie erforderlichen GitHub-Secrets gesetzt sind – nur Status/Existenz verifizieren, niemals Secret-Werte ausgeben.
4. Den kompletten Lauf von Clip-Auswahl bis `ready` mit einem autorisierten, gezielt ausgewählten Clip sicher testen. Ein `ready`-Status allein belegt noch keine TikTok-Veröffentlichung.
5. Zernio-Presign, tatsächlichen Upload und TikTok-Post getrennt testen, nur mit Nutzerfreigabe und gültigen, sicher hinterlegten Secrets.
6. Vor Migrationen Remote-Schema prüfen. Vor Render-Freigabe Ausgabe mit `ffprobe`, Audio- und Bildkontrolle validieren; Mängel beheben und neu rendern.
7. Prüfen, ob die produktiven Endpunkte und die ältere `orchestrator.mjs`-Strecke zur neuen Edit-Pipeline passen oder ob es zwei teilweise unabhängige Abläufe gibt.
8. Den Konflikt zwischen Nutzerpräferenz (HyperFrames, HTML → MP4) und aktuellem FFmpeg-Rendering klären; vor HyperFrames-Implementierung die offizielle Dokumentation lesen.

## Starttext für einen neuen Claude-Code-Chat

> Lies zuerst `CLAUDE_HANDOFF.md`, danach prüfe den aktuellen Git-Stand und die relevanten Workflows/Skripte. Das Projekt ist `RestlessClipper/restlessClipper`. Beachte, dass `PLAN.md` noch Phase 1 nennt, während die Implementierung und die neuesten Commits deutlich weiter sind; ändere den Plan oder starte keine Phase eigenmächtig, bevor der Widerspruch geklärt ist. Arbeite nur an der aktuellen freigegebenen Phase. Verifiziere die tägliche Split-Edit-Pipeline und ihren tatsächlichen Upload-/Publishing-Umfang, ohne Secrets offenzulegen oder Migrationen blind erneut auszuführen. Bei jedem Render FFmpeg-/`ffprobe`-Ergebnis und Bilder prüfen. Änderungen testen, Dokumentation aktualisieren, committen und danach auf „weiter“ warten.
