// ===========================================================================
// Caption- und Hashtag-Generierung (Phase 7 Teil 2 / Anforderung 18)
//
// Zwei Wege:
//  1. Regelbasiert (Immer verfügbar, keine API-Kosten) – Standard
//  2. OpenRouter – NUR kostenlose Modelle (`:free`), optional
//
// Regeln:
//  - Deutsch, kurz, kein irreführendes Clickbait
//  - Keine erfundenen Zahlen/Behauptungen
//  - Hashtags nur relevant (Nische + Streamer + Spiel)
//  - Max 2200 Zeichen (TikTok-Caption-Limit)
// ===========================================================================

const MAX_CAPTION_CHARS = 2200;

// Ereignis-Typ → natürlicher deutscher Hook (kein erfundener Kontext)
const EVENT_HOOKS = {
  funny_moment: ['Das war zu gut 😂', 'Der Moment 😭', 'Ich kann nicht mehr'],
  surprise: ['Damit hat niemand gerechnet 😳', 'Plot Twist live 😮', 'WAS war das?!'],
  death: ['Und dann das 💀', 'Der Tod kam um die Ecke 💀', 'RIP in diesem Moment'],
  good_play: ['Sauber gespielt 🔥', 'Das war Kunst 🎯', 'Big Brain Moment'],
  hype: ['Chat war nicht mehr zu halten 🔥', 'Der Moment, den alle gefeiert haben'],
  chat_spike: ['Der Chat ist explodiert 💥', 'Chat-Kollaps live'],
};

// Streamer-Slugs → Anzeigeform für Hashtags
export function streamerHashtag(slug) {
  if (!slug) return null;
  const clean = String(slug).replace(/[^a-zA-Z0-9äöüÄÖÜß]/g, '');
  if (!clean) return null;
  return `#${clean.toLowerCase()}`;
}

/**
 * Bereinigt Hashtags: nur Buchstaben/Ziffern/Umlaute, #-Präfix, dedupliziert.
 */
export function normalizeHashtags(tags) {
  const out = [];
  const seen = new Set();
  for (const t of tags || []) {
    if (!t) continue;
    const clean = String(t).replace(/^#+/, '').replace(/[^a-zA-Z0-9äöüÄÖÜß_]/g, '').toLowerCase();
    if (!clean) continue;
    const tag = `#${clean}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

/**
 * Regelbasierte Caption + Hashtags.
 * @param {object} p
 * @param {string} p.eventType
 * @param {string} p.streamerSlug
 * @param {string} [p.gameName]
 * @param {string[]} [p.extraTags]
 * @returns {{caption:string, hashtags:string[], source:'rules'}}
 */
export function buildCaptionRules({ eventType, streamerSlug, gameName, extraTags = [] }) {
  const hooks = EVENT_HOOKS[eventType] || ['Moment aus dem Stream 🎮'];
  const hook = hooks[0];

  const tags = normalizeHashtags([
    'gta',
    'gtav',
    'gaming',
    'tiktokgaming',
    gameName ? gameName.replace(/\s+/g, '') : null,
    streamerHashtag(streamerSlug),
    ...extraTags,
  ]).slice(0, 8); // TikTok: nicht mehr als nötig

  // Ziel-Query (Streamer + Spiel) direkt in die ersten ~150 Zeichen: TikTok
  // indiziert Caption, On-Screen-Text und Audio – die Caption muss den
  // Suchbegriff (Streamer/Spiel) vorn tragen, nicht erst am Ende.
  let caption = hook;
  if (streamerSlug) {
    const display = streamerSlug.charAt(0).toUpperCase() + streamerSlug.slice(1);
    caption += ` – Stream: ${display}`;
  }
  if (gameName) {
    caption += ` | ${gameName.trim()}`;
  }
  caption += '\n' + tags.join(' ');

  // Sicherheit: Länge begrenzen
  if (caption.length > MAX_CAPTION_CHARS) {
    caption = caption.slice(0, MAX_CAPTION_CHARS - 1) + '…';
  }

  return { caption, hashtags: tags, source: 'rules' };
}

/**
 * Prüft, ob ein Modellname ein nachweislich kostenloses Modell ist.
 * Nur `:free`-Suffix ist erlaubt (Regel: keine kostenpflichtigen APIs).
 */
export function isFreeModel(model) {
  return typeof model === 'string' && model.endsWith(':free');
}

// Harte Regeln für die LLM-Ausgabe: Diese Inhalte sind unzulässig.
const BANNED_CLAIM_PATTERNS = [
  /\d+\s*(millionen|mio|prozent|%)/i,      // unbelegte Zahlen
  /studie zeigt|laut studien/i,            // erfundene Studien
  /garantiert|100\s*%|niemals zuvor/i,     // Leerbehauptungen
  /bitte klicken|werde reich|jetzt sofort/i, // Clickbait
];

/**
 * Validiert einen LLM-generierten Text. Gibt null zurück wenn unzulässig.
 */
export function validateCaptionText(text) {
  if (!text || typeof text !== 'string') return null;
  const t = text.trim();
  if (t.length < 3) return null;
  if (t.length > MAX_CAPTION_CHARS) return null;
  for (const p of BANNED_CLAIM_PATTERNS) {
    if (p.test(t)) return null;
  }
  return t;
}

/**
 * Optional: Caption über OpenRouter erzeugen (nur kostenloses Modell).
 * Fällt bei Fehlern oder Validierungsproblemen auf Regeln zurück.
 *
 * @param {object} env – muss OPENROUTER_API_KEY + OPENROUTER_MODEL (`:free`) haben
 * @param {object} params – { eventType, streamerSlug, gameName }
 * @returns {Promise<{caption, hashtags, source}>}
 */
export async function buildCaption(env, params) {
  const fallback = buildCaptionRules(params);
  const model = env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';

  // Nur kostenlose Modelle
  if (!env.OPENROUTER_API_KEY || !isFreeModel(model)) return fallback;

  try {
    const prompt = `Schreibe eine kurze deutsche TikTok-Caption für einen Gaming-Clip.
Ereignistyp: ${params.eventType || 'gaming'}. Streamer: ${params.streamerSlug || 'unbekannt'}. Spiel: ${params.gameName || '–'}.
Regeln: max 120 Zeichen, den Streamer und das Spiel nennen, keine Zahlen/Studien erfinden, kein Clickbait, 1 Emoji erlaubt.
Antworte NUR mit der Caption (eine Zeile).`;

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 80,
        temperature: 0.8,
      }),
    });
    if (!res.ok) return fallback;

    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content;
    const text = validateCaptionText(raw);
    if (!text) return fallback;

    return {
      caption: `${text}\n${fallback.hashtags.join(' ')}`,
      hashtags: fallback.hashtags,
      source: 'openrouter',
      model,
    };
  } catch {
    return fallback;
  }
}
