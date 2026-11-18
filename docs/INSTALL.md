# Installation & Bedienung

## Voraussetzungen
- Node.js 20+
- Cloudflare-Account (Wrangler)
- GitHub-Account
- Supabase-Account (kostenlos)
- Twitch-Developer-Account (kostenlos)
- OpenRouter-Account (kostenlos, nur `:free`-Modelle)
- Zernio-Account (kostenlos, 2 Konten)

## 1. Repository klonen
```bash
git clone <repo-url>
cd gta-clipping-platform
```

## 2. Worker-Abhängigkeiten
```bash
cd worker
npm install
cd ..
```

## 3. Secrets anlegen (NIE im Code!)
```bash
# Cloudflare
wrangler secret put TWITCH_CLIENT_ID
wrangler secret put TWITCH_CLIENT_SECRET
wrangler secret put TWITCH_EVENTSUB_SECRET
wrangler secret put SUPABASE_JWT_SECRET
wrangler secret put ZERNIO_API_KEY
wrangler secret put OPENROUTER_API_KEY

# GitHub (Settings → Secrets and variables → Actions)
TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET, SUPABASE_SERVICE_ROLE_KEY,
ZERNIO_API_KEY, OPENROUTER_API_KEY, CLOUDFLARE_API_TOKEN
```

## 4. Datenbank initialisieren
```bash
# D1 erstellen
wrangler d1 create gta-clipping
# ID in wrangler.toml eintragen (database_id)
# Schema + Seed
npm run db:init:local    # lokal
npm run db:init:remote   # produktiv
npm run db:seed:local
npm run db:seed:remote
```

## 5. Dashboard deployen
```bash
# dashboard/ nach Cloudflare Pages deployen (Build: keiner, Output: dashboard/)
wrangler pages deploy dashboard --project-name=gta-clipping-dashboard
```

## 6. Worker deployen
```bash
cd worker
wrangler deploy
```

## 7. Lokale Entwicklung
```bash
cd worker
wrangler dev
# Dashboard öffnet sich auf http://localhost:8787 (nur wenn Worker läuft)
```

## 8. Tests
```bash
npm test
```

## Betrieb
- **Cron:** alle 5 Min via `wrangler.toml` (`[triggers] crons`)
- **Modus A/B:** `PUBLISH_MODE` in settings (Dashboard → Einstellungen)
- **Post-Modus:** `POST_MODE=draft` (Start) oder `live`
- **Kosten:** Dashboard → Kosten & Ressourcen zeigt Kontingente
