-- ===========================================================================
-- GTA Clipping Platform – Cloudflare D1 Schema (SQLite)
-- Idempotent: kann mehrfach ausgeführt werden.
-- ===========================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Streamer & Plattformen
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platforms (
  id          TEXT PRIMARY KEY,          -- 'twitch' | 'youtube'
  label       TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS streamers (
  id                  TEXT PRIMARY KEY,  -- slug, z.B. 'trymacs'
  display_name        TEXT NOT NULL,
  platform_id         TEXT NOT NULL REFERENCES platforms(id),
  external_id         TEXT,              -- Twitch user id (numerisch)
  priority            INTEGER NOT NULL DEFAULT 5,
  monitoring_enabled  INTEGER NOT NULL DEFAULT 1,
  auto_publish_enabled INTEGER NOT NULL DEFAULT 0,
  notes               TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_streamers_platform ON streamers(platform_id, monitoring_enabled);

-- ---------------------------------------------------------------------------
-- Berechtigungen (Rechte pro Streamer, getrennt vom Monitoring)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS permissions (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id           TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
  status                TEXT NOT NULL CHECK (status IN (
                          'unchecked','request_sent','granted','denied',
                          'expired','processing_allowed','publishing_allowed')),
  permission_type       TEXT,             -- z.B. 'written', 'email', 'contract'
  scope                 TEXT,             -- 'clips','full_stream','vod_only'
  allowed_platforms     TEXT,             -- CSV: 'tiktok,youtube'
  allowed_purposes      TEXT,             -- CSV: 'clip,publish,monetize'
  valid_from            TEXT,
  valid_until           TEXT,
  evidence_ref          TEXT,             -- Pfad/URL zum Nachweis
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_permissions_streamer ON permissions(streamer_id, status);

-- ---------------------------------------------------------------------------
-- Stream-Sessions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stream_sessions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id     TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
  external_id     TEXT,                   -- Twitch stream id
  title           TEXT,
  game_name       TEXT,
  game_id         TEXT,
  is_gta          INTEGER NOT NULL DEFAULT 0,
  viewer_count    INTEGER,
  started_at      TEXT,
  ended_at        TEXT,
  last_seen_live  TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(streamer_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_sessions_streamer ON stream_sessions(streamer_id, started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_live ON stream_sessions(ended_at, is_gta);

-- ---------------------------------------------------------------------------
-- Chat-Nachrichten (kurzlebig – Retention siehe config)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chat_messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    INTEGER REFERENCES stream_sessions(id) ON DELETE CASCADE,
  streamer_id   TEXT NOT NULL,
  ts            TEXT NOT NULL,            -- ISO-8601 mit ms
  user_id       TEXT,
  user_name     TEXT,
  message       TEXT NOT NULL,
  emotes        TEXT,                     -- JSON-Array
  badges        TEXT,                     -- JSON-Array
  msg_type      TEXT DEFAULT 'chat',      -- chat | sub | cheer | raid
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_session_ts ON chat_messages(session_id, ts);
CREATE INDEX IF NOT EXISTS idx_chat_streamer_ts ON chat_messages(streamer_id, ts);

-- ---------------------------------------------------------------------------
-- Erkannte Events (Hype-Momente)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS detected_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id      INTEGER REFERENCES stream_sessions(id) ON DELETE SET NULL,
  streamer_id     TEXT NOT NULL,
  event_type      TEXT NOT NULL,          -- laugh|death|shout|rp_moment|surprise|...
  start_ts        TEXT NOT NULL,          -- im Stream-Zeitstrahl
  end_ts          TEXT NOT NULL,
  peak_ts         TEXT,
  description     TEXT,
  source          TEXT NOT NULL DEFAULT 'chat', -- chat|audio|video|fused
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_streamer ON detected_events(streamer_id, start_ts);

-- ---------------------------------------------------------------------------
-- Scores (versioniert, um spätere Gewichtungsänderungen nachvollziehbar zu machen)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS event_scores (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id          INTEGER NOT NULL REFERENCES detected_events(id) ON DELETE CASCADE,
  hype_score        REAL,
  virality_score    REAL,
  hype_breakdown    TEXT,                 -- JSON der Teilfaktoren
  virality_breakdown TEXT,                -- JSON
  scoring_version   TEXT NOT NULL,        -- z.B. 'hype-v1'
  model_name        TEXT,                 -- z.B. openrouter-Modell oder 'rules-v1'
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_scores_event ON event_scores(event_id);

-- ---------------------------------------------------------------------------
-- Clips
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clips (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id          INTEGER REFERENCES detected_events(id) ON DELETE SET NULL,
  streamer_id       TEXT NOT NULL,
  storage_key       TEXT,                 -- R2-Key, solange nicht veröffentlicht
  duration_seconds  REAL,
  width             INTEGER,
  height            INTEGER,
  fps               REAL,
  status            TEXT NOT NULL DEFAULT 'candidate'
                     CHECK (status IN ('candidate','processing','ready','rejected','qc_failed','published','archived','deleted')),
  qc_passed         INTEGER,
  qc_report         TEXT,                 -- JSON
  dedupe_phash      TEXT,
  dedupe_audio_fp   TEXT,
  subtitle_style    TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  source_url        TEXT,                   -- direkte Clip-URL (z.B. Twitch-Clip-MP4)
  game_name         TEXT,                   -- Twitch-Kategorie des Clips
  layout            TEXT DEFAULT 'split',   -- 'facecam' | 'split' (siehe lib/layout.js)
  facecam_box       TEXT                    -- erkannte Facecam-Position (JSON)
);
CREATE INDEX IF NOT EXISTS idx_clips_status ON clips(status, created_at);
CREATE INDEX IF NOT EXISTS idx_clips_streamer ON clips(streamer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_clips_phash ON clips(dedupe_phash);

CREATE TABLE IF NOT EXISTS clip_subtitles (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  clip_id     INTEGER NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  language    TEXT NOT NULL DEFAULT 'de',
  format      TEXT NOT NULL DEFAULT 'ass',  -- ass|srt|json
  content_ref TEXT NOT NULL,                -- R2-Key oder Inline-JSON-Ref
  style       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clip_captions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  clip_id       INTEGER NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  language      TEXT NOT NULL DEFAULT 'de',
  caption       TEXT NOT NULL,
  hashtags      TEXT,                       -- JSON-Array
  source        TEXT NOT NULL DEFAULT 'rules', -- rules|openrouter
  model_name    TEXT,
  approved      INTEGER NOT NULL DEFAULT 0,
  approved_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------------------
-- Veröffentlichung (Zernio)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS publishing_jobs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  clip_id           INTEGER NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  platform          TEXT NOT NULL DEFAULT 'tiktok',
  mode              TEXT NOT NULL,           -- 'A' | 'B'
  post_mode         TEXT NOT NULL,           -- 'draft' | 'live'
  idempotency_key   TEXT NOT NULL UNIQUE,
  status            TEXT NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued','uploading','posted','failed','cancelled','blocked_no_rights')),
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT,
  scheduled_for     TEXT,
  caption           TEXT,
  hashtags          TEXT,                   -- JSON-Array
  tiktok_settings   TEXT,                   -- JSON (Consent-Flags nie voreinstellen!)
  zernio_post_id    TEXT,
  media_url         TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON publishing_jobs(status, created_at);

CREATE TABLE IF NOT EXISTS zernio_posts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id            INTEGER REFERENCES publishing_jobs(id) ON DELETE SET NULL,
  zernio_post_id    TEXT UNIQUE,
  media_url         TEXT,
  status            TEXT,                   -- von Zernio zurückgegeben
  privacy_level     TEXT,
  raw_response      TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_zernio_posts_status ON zernio_posts(status);

-- ---------------------------------------------------------------------------
-- Performance
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS performance_metrics (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  zernio_post_id  TEXT NOT NULL,
  clip_id         INTEGER REFERENCES clips(id) ON DELETE CASCADE,
  fetched_at      TEXT NOT NULL,
  views           INTEGER,
  likes           INTEGER,
  comments        INTEGER,
  shares          INTEGER,
  watch_time_avg  REAL,
  retention_pct   REAL,
  raw             TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_perf_post ON performance_metrics(zernio_post_id, fetched_at);

-- ---------------------------------------------------------------------------
-- Betrieb: Jobs, Fehler, Einstellungen, Ressourcen
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS processing_jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  job_type      TEXT NOT NULL,      -- monitor|hype|clip|publish|metrics|cleanup
  target_id     TEXT,
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','running','done','failed','skipped')),
  runner        TEXT,               -- z.B. 'github-actions#1234'
  started_at    TEXT,
  finished_at   TEXT,
  error         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_proc_jobs ON processing_jobs(job_type, status, created_at);

CREATE TABLE IF NOT EXISTS error_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  severity      TEXT NOT NULL DEFAULT 'error', -- debug|info|warn|error|fatal
  source        TEXT NOT NULL,                 -- worker|action|script
  context       TEXT,
  message       TEXT NOT NULL,
  details       TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_errors_created ON error_logs(severity, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,           -- JSON
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS resource_usage (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  service       TEXT NOT NULL,          -- github|workers|d1|r2|supabase|openrouter|zernio
  metric        TEXT NOT NULL,          -- minutes|requests|rows_written|storage_bytes|tokens|posts
  value         REAL NOT NULL,
  limit_value   REAL,
  period_start  TEXT NOT NULL,
  measured_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_usage_service ON resource_usage(service, period_start);

-- ---------------------------------------------------------------------------
-- Dedupe: bereits verarbeitete Zeitfenster (verhindert Doppelverarbeitung)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS processed_windows (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id   TEXT NOT NULL,
  window_start  TEXT NOT NULL,
  window_end    TEXT NOT NULL,
  event_id      INTEGER REFERENCES detected_events(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(streamer_id, window_start, window_end)
);

-- ---------------------------------------------------------------------------
-- Autorisiertes Videomaterial (Phase 4)
-- Nur Quellen mit dokumentierter Erlaubnis dürfen verarbeitet werden.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS video_sources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id   TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('streamer_file','authorized_feed','published_vod')),
  location      TEXT NOT NULL,            -- URL oder R2-Key
  session_id    INTEGER REFERENCES stream_sessions(id) ON DELETE SET NULL,
  duration_seconds REAL,
  width         INTEGER,
  height        INTEGER,
  fps           REAL,
  permission_ref TEXT,                    -- Verweis auf permissions.id oder Nachweis
  verified_at   TEXT,
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sources_streamer ON video_sources(streamer_id, created_at);

-- ---------------------------------------------------------------------------
-- Scoring-Versionen (Phase 8): Modellversionierung, nachvollziehbare Änderungen.
-- Kein automatisches Training – nur manuell dokumentierte Versionen.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS scoring_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  version     TEXT NOT NULL UNIQUE,          -- z.B. 'hype-v2'
  weights     TEXT,                          -- JSON
  rationale   TEXT,
  changed_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
