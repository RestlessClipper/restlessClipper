// D1-Helfer. Alle Zugriffe laufen über diese Funktionen, damit die
// Datenbank später getestet/getauscht werden kann, ohne die Routen zu ändern.

export function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

export async function all(env, sql, params = []) {
  return env.DB.prepare(sql).bind(...params).all();
}

export async function get(env, sql, params = []) {
  return env.DB.prepare(sql).bind(...params).first();
}

export async function run(env, sql, params = []) {
  return env.DB.prepare(sql).bind(...params).run();
}

// ---------------------------------------------------------------------------
// Settings: JSON-Werte pro Key, mit Default aus config/defaults.json
// ---------------------------------------------------------------------------
export async function getSetting(env, key, fallback) {
  const row = await get(env, `SELECT value FROM settings WHERE key = ?`, [key]);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export async function setSetting(env, key, value) {
  await run(
    env,
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    [key, JSON.stringify(value)]
  );
}

// ---------------------------------------------------------------------------
// Logging: zentral in error_logs, damit das Dashboard alle Meldungen zeigt
// ---------------------------------------------------------------------------
export async function log(env, severity, source, message, context = null, details = null) {
  await run(
    env,
    `INSERT INTO error_logs (severity, source, context, message, details) VALUES (?, ?, ?, ?, ?)`,
    [severity, source, context ?? null, String(message), details ?? null]
  );
}
