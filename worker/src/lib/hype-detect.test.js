import test from 'node:test';
import assert from 'node:assert/strict';
import { chatMetrics, hypeScore, countHypeKeywords, isSpamLike } from './hype.js';

// Hilfsfunktion: erzeugt Chat-Nachrichten für einen Zeitraum
function makeMsgs(count, startMs = 0, stepMs = 100) {
  return Array.from({ length: count }, (_, i) => ({
    ts: new Date(startMs + i * stepMs).toISOString(),
    user_id: `u${i % 20}`,
    user_name: `user${i % 20}`,
    message: i % 3 === 0 ? 'WTF BRO HAHAHA' : (i % 7 === 0 ? 'aaaaaa' : 'normal chat'),
    emotes: '[]',
    badges: '[]',
    msg_type: 'chat',
  }));
}

test('Metriken: starker Hype erreicht hohen Score', () => {
  const msgs = makeMsgs(600); // 600 Msg in 60s, teils Hype, teils Spam
  const m = chatMetrics(msgs);
  const s = hypeScore(m);
  assert.ok(m.messages > 300, 'die meisten Nachrichten bleiben');
  assert.ok(m.spamRemoved > 0, 'Spam wurde erkannt');
  assert.ok(s > 20, `Score sollte hoch sein, war ${s}`);
});

test('Metriken: ruhiger Chat bleibt unter Clip-Schwelle', () => {
  const msgs = makeMsgs(8, 0, 2000).map((x) => ({ ...x, message: 'jo', user_id: x.user_id }));
  const m = chatMetrics(msgs);
  const s = hypeScore(m);
  assert.ok(s < 30, `ruhiger Chat sollte niedrig sein, war ${s}`);
});

test('Spam-Flut allein erzeugt keinen hohen Score', () => {
  const msgs = Array.from({ length: 500 }, (_, i) => ({
    ts: new Date(i * 100).toISOString(),
    user_id: 'bot1',
    user_name: 'bot1',
    message: 'follow for follow',
    emotes: '[]', badges: '[]', msg_type: 'chat',
  }));
  const m = chatMetrics(msgs);
  const s = hypeScore(m);
  assert.equal(m.messages, 0, 'alle als Spam entfernt');
  assert.ok(s < 10, `Spam darf nicht triggern, war ${s}`);
});

test('Keywords werden einzeln nicht zur Entscheidung', () => {
  // Ein einzelnes "WTF" reicht nicht für Hype
  const msgs = [{ ts: new Date().toISOString(), user_id: 'u1', user_name: 'u1', message: 'WTF', emotes: '[]', badges: '[]', msg_type: 'chat' }];
  const m = chatMetrics(msgs);
  const s = hypeScore(m);
  assert.ok(s < 20, `einzelnes Keyword darf nicht triggern, war ${s}`);
});

test('spamRemoved-Anteil bei >50% blockiert Hype', () => {
  const spam = Array.from({ length: 100 }, (_, i) => ({
    ts: new Date(i * 10).toISOString(), user_id: 'u', user_name: 'u',
    message: 'aaaaaaa', emotes: '[]', badges: '[]', msg_type: 'chat',
  }));
  const real = Array.from({ length: 10 }, (_, i) => ({
    ts: new Date(i * 10).toISOString(), user_id: `u${i}`, user_name: `u${i}`,
    message: 'echt', emotes: '[]', badges: '[]', msg_type: 'chat',
  }));
  const m = chatMetrics([...spam, ...real]);
  assert.ok(m.spamRemoved > m.messages * 0.5, 'Spam dominiert');
});

test('isSpamLike: Wiederholung, F4F, leer, Kurztext', () => {
  assert.equal(isSpamLike('aaaaaaaaa'), true);
  assert.equal(isSpamLike('follow for follow'), true);
  assert.equal(isSpamLike(''), true);
  assert.equal(isSpamLike('ab'), true, 'zu kurz');
  assert.equal(isSpamLike('echter Chat hier'), false);
});

test('countHypeKeywords: deutsche Umgangssprache', () => {
  assert.ok(countHypeKeywords('WTF BRO HAHAHA NEIN WAS') >= 4);
  assert.ok(countHypeKeywords('DIGGA KRANK GEIL') >= 2);
  assert.equal(countHypeKeywords('guten morgen'), 0);
});
