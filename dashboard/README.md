# Dashboard – GTA Clipping Platform

Statisches Frontend für Cloudflare Pages.

## Bereiche
1. **Live-Monitoring** – Streamer-Status, GTA-Erkennung, Hype-Momente
2. **Clip-Verwaltung** – Vorschau, Scores, Status, Freigabe
3. **Streamer-Verwaltung** – Hinzufügen, Entfernen, Rechte, GTA-Aktivität
4. **Performance** – Views, Likes, Kommentare, Shares, Vergleiche
5. **Einstellungen** – Scoring, Clip-Länge, Untertitel, Zernio, Automatisierung
6. **Kosten & Ressourcen** – Kontingente, Warnungen, Pausierungen

## Bereitstellung
```bash
wrangler pages deploy dashboard --project-name=gta-clipping-dashboard
```

## Design
- Dunkel, responsive, keine Logo-Intros, große kontrastreiche Schrift
- Safe Zone beachten (unten 20 %, rechts 15 %, oben 8 %)
