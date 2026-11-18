// Rechte-Prüfung. Kernregel: Öffentlicher Stream ≠ Erlaubnis.
// Status-Verlauf: unchecked → request_sent → granted | denied | expired
//                  → processing_allowed → publishing_allowed

const PROCESSING_OK = new Set(['granted', 'processing_allowed', 'publishing_allowed']);
const PUBLISHING_OK = new Set(['publishing_allowed']);

function csvSet(csv) {
  if (!csv) return new Set();
  return new Set(String(csv).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/**
 * Prüft, ob für einen Streamer eine Aktion erlaubt ist.
 * @returns {{allowed:boolean, reason:string, status:string, scope:string|null}}
 */
export async function checkRight(env, streamerId, action /* 'process' | 'publish' */) {
  const row = await env.DB.prepare(
    `SELECT status, scope, allowed_platforms, allowed_purposes, valid_until
       FROM permissions
      WHERE streamer_id = ?
      ORDER BY id DESC LIMIT 1`
  ).bind(streamerId).first();

  if (!row) {
    return { allowed: false, reason: 'no_permission_record', status: 'missing', scope: null };
  }

  // Gültigkeit
  if (row.valid_until && new Date(row.valid_until) < new Date()) {
    return { allowed: false, reason: 'permission_expired', status: row.status, scope: row.scope };
  }
  if (row.status === 'denied') {
    return { allowed: false, reason: 'permission_denied', status: row.status, scope: row.scope };
  }
  if (row.status === 'unchecked' || row.status === 'request_sent') {
    return { allowed: false, reason: 'permission_not_granted', status: row.status, scope: row.scope };
  }

  const allowed = action === 'publish' ? PUBLISHING_OK.has(row.status) : PROCESSING_OK.has(row.status);
  if (!allowed) {
    return { allowed: false, reason: `status_allows_${action}_no`, status: row.status, scope: row.scope };
  }

  // Scope-Prüfung (Processing braucht mind. 'clips' oder 'full_stream')
  if (action === 'process' && row.scope && !/clips|full_stream|vod/.test(String(row.scope).toLowerCase())) {
    return { allowed: false, reason: 'scope_missing', status: row.status, scope: row.scope };
  }

  return { allowed: true, reason: 'ok', status: row.status, scope: row.scope, platforms: csvSet(row.allowed_platforms), purposes: csvSet(row.allowed_purposes) };
}

/**
 * Blockiert eine Aktion hart, wenn das Recht fehlt. Wirft Fehler mit klarer Meldung.
 */
export async function requireRight(env, streamerId, action) {
  const r = await checkRight(env, streamerId, action);
  if (!r.allowed) {
    const err = new Error(`REQUIRED_RIGHT_MISSING: ${action} for ${streamerId} (${r.reason})`);
    err.status = 403;
    err.code = r.reason;
    throw err;
  }
  return r;
}
