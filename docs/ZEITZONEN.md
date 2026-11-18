# Zeitzonen-Hinweise

- **Zielzeit:** täglich 19:00 Europe/Berlin
- **Cron in GitHub Actions ist UTC**
  - CET (Winter): 19:00 Berlin = **18:00 UTC** → `cron: '0 18 * * *'`
  - MESZ (Sommer): 19:00 Berlin = **17:00 UTC** → `cron: '0 17 * * *'`
- **Umstellung:** GitHub Actions-Cron kann keine dynamische Zeitzone. Empfehlung:
  1. Workflow zweimal jährlich manuell anpassen (März/Okt.), oder
  2. Innerhalb des Jobs via `TZ=Europe/Berlin` rechnen, oder
  3. Cloudflare Cron Trigger mit `CRON_TZ=Europe/Berlin` nutzen (unterstützt Zeitzone).

> Aktuell (Stand 2026-11-18): Winterzeit → `0 18 * * *` ist korrekt.
