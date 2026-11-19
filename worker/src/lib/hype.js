// Hype-Scoring. Gewichtung aus settings (config/defaults.json als Vorlage).
// WICHTIG: Einzelne Keywords allein entscheiden NIEMALS über einen Clip.

const SPAM_PATTERNS = [
  /^(.+)\1{4,}$/,                      // wiederholte Zeichen ("aaaaa")
  /^(?:follow for follow|like for like|sub me|aboabo)\b/i,
];

const HYPE_KEYWORDS_DE = new Set([
  'wtf', 'bro', 'hahaha', 'nein', 'was', 'clip it', 'ohhhh', 'krank', 'hä',
  'lmao', 'digga', 'was geht ab', 'mega', 'krass', 'geil', 'nicht wahr',
  'um gottes willen', 'ey', 'ohne worte', 'hammer', 'wahnsinn',
]);

export function isSpamLike(message) {
  const m = String(message || '').trim().toLowerCase();
  if (!m) return true;
  if (SPAM_PATTERNS.some((p) => p.test(m))) return true;
  // Sehr kurze reine Emote-Fluten
  if (m.length <= 2) return true;
  return false;
}

export function countHypeKeywords(message) {
  const m = String(message || '').toLowerCase();
  let n = 0;
  for (const kw of HYPE_KEYWORDS_DE) if (m.includes(kw)) n++;
  return n;
}

/**
 * Berechnet Metriken aus einem Zeitfenster von Chat-Nachrichten.
 * @param {Array<{ts:string,user_id:string,message:string,emotes:string|null,msg_type:string}>} msgs
 */
export function chatMetrics(msgs) {
  const clean = msgs.filter((m) => !isSpamLike(m.message));
  const users = new Set(clean.map((m) => m.user_id).filter(Boolean));
  const kwHits = clean.reduce((a, m) => a + countHypeKeywords(m.message), 0);
  const emoteTotal = clean.reduce((a, m) => a + (safeJson(m.emotes, []).length || 0), 0);
  const types = {};
  for (const m of clean) types[m.msg_type] = (types[m.msg_type] || 0) + 1;
  return {
    messages: clean.length,
    distinctUsers: users.size,
    keywordHits: kwHits,
    emotes: emoteTotal,
    types,
    spamRemoved: msgs.length - clean.length,
  };
}

function safeJson(s, fallback) {
  try { return JSON.parse(s ?? 'null') ?? fallback; } catch { return fallback; }
}

/**
 * Hype-Score 0–100.
 * Gewichtung: Chat-Aktivität 30, unterschiedliche Reaktionen 20, sprachliche
 * Inhalte 20, Audioereignisse 15, visuelle Ereignisse 15.
 * Gewichtung ist über settings.hype.weights anpassbar.
 */
export function hypeScore(metrics, weights, audioScore = 0, visualScore = 0) {
  const w = weights || { chat_activity: 30, distinct_reactions: 20, language_content: 20, audio_events: 15, visual_events: 15 };

  // Mindestmenge an Nachrichten, damit ein einzelner Ausruf nicht als Hype gilt.
  // Konfidenz wächst von 0 (keine Msg) bis 1 (>= 20 Msg im Fenster).
  const MIN_CONFIDENCE_MESSAGES = 20;
  const confidence = Math.min(1, (metrics.messages || 0) / MIN_CONFIDENCE_MESSAGES);

  // Chat-Aktivität: Nachrichten im Fenster gegen Referenz (600 Msg/60s = 100)
  const chatActivity = Math.min(100, (metrics.messages / 60 / 10) * 100);
  // Unterschiedliche Reaktionen: unique User gegen Referenz (50 = 100)
  const distinct = Math.min(100, (metrics.distinctUsers / 50) * 100);
  // Sprachliche Inhalte: Keyword-Hits pro Nachricht gegen Referenz (0.5 = 100)
  const lang = Math.min(100, (metrics.messages ? metrics.keywordHits / metrics.messages : 0) / 0.5 * 100);

  const raw =
    chatActivity * (w.chat_activity / 100) +
    distinct * (w.distinct_reactions / 100) +
    lang * (w.language_content / 100) +
    (audioScore || 0) * (w.audio_events / 100) +
    (visualScore || 0) * (w.visual_events / 100);

  // Konfidenz dämpft Score bei zu wenigen Nachrichten.
  return Math.max(0, Math.min(100, Math.round(raw * confidence)));
}

/**
 * Virality-Score 0–100 (regelbasiert als Fallback, OpenRouter später optional).
 * Kriterien: Humor, Überraschung, Emotionalität, Spannung, Verständlichkeit
 * ohne Kontext, Unterhaltungswert, erste 3 Sekunden, Wiedererkennungswert,
 * Zuschauerbindung, Eigenständigkeit, Bild-/Audioqualität.
 *
 * Hier: vereinfachte, nachvollziehbare Heuristik – keine erfundenen Zahlen.
 */
export function viralityScore(clue) {
  const c = clue || {};
  let score = 0;
  // Erste 3 Sekunden mit Bewegung + Text = starker Start
  if (c.hook_first_3s) score += 20;
  // Verständlich ohne Stream-Kontext (Clip hat eigenen Titel/Kontext)
  if (c.context_free) score += 15;
  // Emotionale Reaktion vorhanden (lachen/schreien/überraschung)
  if (c.emotion) score += 15;
  // Überraschungsmoment
  if (c.surprise) score += 15;
  // Humor-Indikator
  if (c.humor) score += 15;
  // Audio/Video-Qualität (QC bestanden)
  if (c.qc_passed) score += 10;
  // Eigenständiger Clip (keine Duplikate)
  if (c.unique) score += 10;
  return Math.max(0, Math.min(100, score));
}
