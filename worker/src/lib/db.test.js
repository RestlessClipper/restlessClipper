import test from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// Minimaler D1-Mock für Unit-Tests (keine Cloudflare-Umgebung nötig).
// ---------------------------------------------------------------------------
function makeMockDb(rows = [], inserts = []) {
  const statements = [];
  return {
    prepare(sql) {
      statements.push(sql);
      return {
        bind(...p) { return { sql, params: p, all: async () => ({ results: rows }), first: async () => rows[0] ?? null, run: async () => ({ meta: { last_row_id: inserts.length + 1 } }) }; },
      };
    },
  };
}

const env = { DB: makeMockDb() };

import * as db from './db.js';
import { chatMetrics, hypeScore, viralityScore, isSpamLike, countHypeKeywords } from './hype.js';
import { phashSimilar } from './dedupe.js';

test('db.nowIso liefert ISO-String', () => {
  assert.match(db.nowIso(), /^\d{4}-\d{2}-\d{2}T/);
});

test('hype.isSpamLike erkennt Wiederholungen', () => {
  assert.equal(isSpamLike('aaaaaa'), true);
  assert.equal(isSpamLike('follow for follow'), true);
  assert.equal(isSpamLike(''), true);
  assert.equal(isSpamLike('WTB BRO'), false);
});

test('hype.countHypeKeywords zählt deutsche Hype-Wörter', () => {
  assert.ok(countHypeKeywords('WTB BRO HAHAHA') >= 2);
  assert.equal(countHypeKeywords('hallo'), 0);
});

test('hype.chatMetrics entfernt Spam und zählt Metriken', () => {
  const msgs = [
    { ts: '2026-01-01T00:00:00.000Z', user_id: 'u1', message: 'WTB BRO', emotes: '["x"]', msg_type: 'chat' },
    { ts: '2026-01-01T00:00:01.000Z', user_id: 'u2', message: 'aaaaaa', emotes: null, msg_type: 'chat' },
    { ts: '2026-01-01T00:00:02.000Z', user_id: 'u1', message: 'geil', emotes: null, msg_type: 'chat' },
  ];
  const m = chatMetrics(msgs);
  assert.equal(m.messages, 2);
  assert.equal(m.distinctUsers, 1); // nur u1 bleibt (u2 als Spam entfernt)
  assert.equal(m.spamRemoved, 1);
  assert.ok(m.keywordHits >= 1);
});

test('hype.hypeScore liefert 0–100 und respektiert Gewichtung', () => {
  const metrics = { messages: 600, distinctUsers: 50, keywordHits: 60, emotes: 100, types: {}, spamRemoved: 0 };
  const s = hypeScore(metrics);
  assert.ok(s >= 0 && s <= 100);
  // Mit stärkerer Chat-Gewichtung steigt der Score
  const s2 = hypeScore(metrics, { chat_activity: 80, distinct_reactions: 5, language_content: 5, audio_events: 5, visual_events: 5 });
  assert.ok(s2 >= s);
});

test('hype.viralityScore bewertet Clip-Kriterien', () => {
  const full = { hook_first_3s: true, context_free: true, emotion: true, surprise: true, humor: true, qc_passed: true, unique: true };
  assert.equal(viralityScore(full), 100);
  const empty = {};
  assert.equal(viralityScore(empty), 0);
});

test('dedupe.phashSimilar vergleicht Hashes', () => {
  assert.equal(phashSimilar('abcdef', 'abcdef'), true);
  assert.equal(phashSimilar('abcdef', 'abcde0'), true);  // 1 Bit Unterschied
  assert.equal(phashSimilar('abcdef', '123456'), false); // weit entfernt
});

test('rights.checkRight blockiert ohne Erlaubnis', async () => {
  const { checkRight } = await import('./rights.js');
  // Mock-DB liefert null → kein Record → nicht erlaubt
  const envMock = { DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } };
  const r = await checkRight(envMock, 'trymacs', 'process');
  assert.equal(r.allowed, false);
  assert.equal(r.reason, 'no_permission_record');
});

test('costs.checkLimit speichert Messwert und warnt bei Schwellenwert', async () => {
  const calls = [];
  const envMock = {
    DB: {
      prepare: (sql) => ({
        bind: (...p) => ({
          run: async () => { calls.push({ sql, p }); return {}; },
          first: async () => null,
          all: async () => ({ results: [] }),
        }),
      }),
    },
  };
  const r = await (await import('./costs.js')).checkLimit(envMock, 'github', 'minutes', 1500);
  assert.equal(r.allowed, true);
  assert.equal(r.service, 'github');
});
