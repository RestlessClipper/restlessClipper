// Kosten- und Kontingentkontrolle.
// Prinzip: Kein stillschweigender Start kostenpflichtiger Nutzung.
// Bei Überschreitung: Job pausieren + Warnung im Dashboard (error_logs + resource_usage).

import { getSetting, run, log } from './db.js';

/**
 * Prüft ein Limit und meldet zurück, ob weitergearbeitet werden darf.
 * @returns {{allowed:boolean, service:string, used:number, limit:number|null, pct:number|null, warn:boolean}}
 */
export async function checkLimit(env, service, metric, used) {
  const limits = (await getSetting(env, 'cost_limits', {})) || {};
  const key = `${service}.${metric}`;
  const limit = limits[key] ?? null;

  // Messwert immer speichern (für Dashboard-Verlauf)
  await run(
    env,
    `INSERT INTO resource_usage (service, metric, value, limit_value, period_start)
     VALUES (?, ?, ?, ?, date('now', 'start of month'))`,
    [service, metric, used, limit]
  );

  if (limit == null) return { allowed: true, service, used, limit: null, pct: null, warn: false };

  const pct = (used / limit) * 100;
  const warn = pct >= (limits.warn_at_pct ?? 75);
  const allowed = pct < (limits.pause_at_pct ?? 95);

  if (warn) {
    await log(env, warn && !allowed ? 'error' : 'warn', 'costs',
      `Kontingent ${service}.${metric}: ${Math.round(pct)}% (${used}/${limit})`,
      JSON.stringify({ service, metric, used, limit })
    );
  }
  if (!allowed) {
    await log(env, 'error', 'costs',
      `KONTINGENT ERREICHT – ${service}.${metric} pausiert (${used}/${limit})`,
      JSON.stringify({ service, metric, used, limit })
    );
  }
  return { allowed, service, used, limit, pct, warn };
}

/**
 * Alle Limits auf einen Blick (für Dashboard-Bereich 6).
 */
export async function usageOverview(env) {
  const rows = await env.DB.prepare(
    `SELECT service, metric, value, limit_value, period_start
       FROM resource_usage
      WHERE period_start = date('now', 'start of month')
      ORDER BY service, metric`
  ).all();
  return rows.results.map((r) => ({
    service: r.service,
    metric: r.metric,
    used: r.value,
    limit: r.limit_value,
    pct: r.limit_value ? Math.round((r.value / r.limit_value) * 100) : null,
  }));
}
