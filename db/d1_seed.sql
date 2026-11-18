-- ===========================================================================
-- GTA Clipping Platform – Seed-Daten
-- Start-Streamer als KANDIDATEN. rights_status = 'unchecked' ist bewusst:
-- Es liegt KEINE Nutzungs-/Veröffentlichungserlaubnis vor.
-- ===========================================================================

INSERT OR IGNORE INTO platforms (id, label, enabled) VALUES
  ('twitch',  'Twitch',  1),
  ('youtube', 'YouTube', 0);

INSERT OR IGNORE INTO streamers
  (id, display_name, platform_id, priority, monitoring_enabled, auto_publish_enabled, notes, updated_at)
VALUES
  ('trymacs',      'Trymacs',          'twitch', 1, 1, 0, 'Start-Kandidat', datetime('now')),
  ('papaplatte',   'Papaplatte',       'twitch', 2, 1, 0, 'Start-Kandidat', datetime('now')),
  ('eliasn97',     'EliasN97',         'twitch', 3, 1, 0, 'Start-Kandidat', datetime('now')),
  ('xrohat',       'Rohat (xRohat)',   'twitch', 4, 1, 0, 'Start-Kandidat', datetime('now')),
  ('montanablack', 'MontanaBlack',     'twitch', 5, 1, 0, 'Start-Kandidat', datetime('now'));

-- Alle Kandidaten starten ohne Rechteprüfung.
INSERT INTO permissions (streamer_id, status, permission_type, scope, allowed_platforms, allowed_purposes)
SELECT s.id, 'unchecked', NULL, NULL, NULL, NULL
FROM streamers s
WHERE NOT EXISTS (SELECT 1 FROM permissions p WHERE p.streamer_id = s.id);
