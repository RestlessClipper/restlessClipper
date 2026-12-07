# Claude Code Übergabe – GTA Clipping Platform

## Projekt

- Repository: `RestlessClipper/restlessClipper`
- Working Directory: `C:\Users\lasem\OneDrive\Desktop\gta-clipping-platform`
- Branch: `main`
- Aktueller Stand: die Implementierung der Phasen 0–9 ist weitgehend vorhanden
- Letzter bekannter Commit: `4249e72 Fix: ffmpeg scale-Parameter (cover ist kein gueltiger Wert)`

## Ziel des neuen Chats

Setze die Plattformentwicklung fort. Prüfe zuerst den aktuellen Git- und Datenbankstand. Arbeite daran, den vollständigen Clip-Render- und Publishing-Flow zuverlässig zu machen.

## Uncommitted Änderungen

- `worker/src/index.js`
  - Endpunkt `/api/zernio/debug` hinzugefügt
  - Zeigt Base-URL, vorhandenen Zernio-Key und nur Key-Präfix/Länge
- `worker/src/lib/zernio.js`
  - Default-Base auf `https://zernio.com/api/v1` geändert
  - Zernio-Fehler enthalten jetzt einen Ausschnitt der API-Antwort
- `worker/src/lib/twitch_clips.js`
  - Speichert `game_name` und Layout in der `clips`-Tabelle
  - Verwendet `pickLayout()` für `facecam` oder `split`
- `worker/src/lib/layout.js`
  - Neue Layout-Auswahl und Split-Filter-Funktionen
- `worker/src/lib/layout.test.js`
  - Tests für `facecam`, `split` und Split-Rendering
- `db/add_clip_columns.sql`
  - SQL-Migration für `game_name` und `layout`

Nicht versehentlich zurücksetzen oder überspielen. Vor einem Commit Änderungen gezielt prüfen.

## Datenbankmigration

Die Migration ist noch nicht nachgewiesen ausgeführt:

```powershell
npx wrangler d1 execute gta-clipping --remote --file=./db/add_clip_columns.sql
```

Für einen lokalen Test:

```powershell
npx wrangler d1 execute gta-clipping --local --file=./db/add_clip_columns.sql
```

Die Migration enthält:

```sql
ALTER TABLE clips ADD COLUMN game_name TEXT;
ALTER TABLE clips ADD COLUMN layout TEXT DEFAULT 'split';
```

## Aktuelle Tests

Korrekter Befehl:

```powershell
cd worker
npm test
```

Ergebnis: 112 Tests bestanden, 0 fehlgeschlagen.

Hinweis: Das root-NPM-Skript `npm test` zeigt aktuell auf ein nicht vorhandenes Verzeichnis `tests/`. Das ist ein bestehender Konfigurationsfehler und sollte korrigiert werden.

Der GitHub-Workflow verwendet bereits den korrekten Worker-Testbefehl:

```powershell
cd worker
npm ci
node --test src/lib/*.test.js
```

## Offene Punkte

1. D1-Migration lokal und/oder remote ausführen.
2. Prüfen, ob `layout` tatsächlich durch den finalen FFmpeg-Render verwendet wird.
3. Verifizieren, dass die Clip-Kandidaten nach dem Render Status und Pfad korrekt aktualisieren.
4. Zernio mit gültigem Secret testen:
   - `/api/zernio/debug`
   - Presign
   - Upload
   - Post-Erstellung
5. `.github/workflows/chat_collector.yml` anlegen oder vorhandene Workflows vervollständigen.
6. Root-`package.json` korrigieren, damit `npm test` die Worker-Tests ausführt.
7. Aktuelle Änderungen testen und committen.

## Wichtige Befehle

```powershell
git --no-pager status --short --branch
git --no-pager diff --stat
git --no-pager diff
cd worker
npm test
npm run lint
```

## Relevante Dateien

- `PROJECT_STATUS.md`
- `PLAN.md`
- `ROADMAP.md`
- `ARCHITECTURE.md`
- `CHANGELOG.md`
- `docs/INSTALL.md`
- `worker/src/index.js`
- `worker/src/lib/twitch_clips.js`
- `worker/src/lib/layout.js`
- `worker/src/lib/zernio.js`
- `scripts/render_clip.mjs`
- `scripts/render_final.mjs`
- `scripts/orchestrator.mjs`
- `.github/workflows/render.yml`
- `.github/workflows/test.yml`

## Bevorzugter nächster Auftrag

> Setze die GTA-Clipping-Plattform fort. Prüfe zuerst den Git- und Datenbankstand. Führe danach die D1-Migration `db/add_clip_columns.sql` aus und verifiziere, ob `layout` vom Twitch-Clip-Registrierungsflow bis zum finalen FFmpeg-Render tatsächlich verwendet wird. Danach teste Zernio-Presign/Post mit dem bestehenden Konfigurationsmodell und korrigiere nur die konkret nachgewiesenen Fehler.
