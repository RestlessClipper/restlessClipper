import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCaptionRules, normalizeHashtags, validateCaptionText, isFreeModel, streamerHashtag } from './captions.js';

test('Captions: regelbasiert erzeugt Caption mit Hashtags', () => {
  const r = buildCaptionRules({ eventType: 'funny_moment', streamerSlug: 'trymacs', gameName: 'Grand Theft Auto V' });
  assert.ok(r.caption.length > 0);
  assert.equal(r.source, 'rules');
  assert.ok(r.hashtags.includes('#gta'));
  assert.ok(r.hashtags.includes('#trymacs'));
  // Caption beschreibt nur den Clip-Hook (kein Streamer/Spiel-Praefix)
  assert.ok(r.caption.includes('Das war zu gut'));
});

test('Captions: unbekannter Ereignistyp nutzt Fallback-Hook', () => {
  const r = buildCaptionRules({ eventType: 'unknown_type', streamerSlug: 'x' });
  assert.ok(r.caption.includes('Moment aus dem Stream'));
});

test('Captions: Caption bleibt unter 2200 Zeichen', () => {
  const r = buildCaptionRules({ eventType: 'hype', streamerSlug: 'a', extraTags: Array.from({ length: 50 }, (_, i) => `tag${i}`) });
  assert.ok(r.caption.length <= 2200);
});

test('normalizeHashtags: dedupliziert und normalisiert', () => {
  const tags = normalizeHashtags(['#GTA', 'gta', '#Gaming', '', null, '#gtav', 'gtav']);
  assert.deepEqual(tags, ['#gta', '#gaming', '#gtav']);
});

test('normalizeHashtags: entfernt Sonderzeichen', () => {
  const tags = normalizeHashtags(['#foo-bar!', '#äöü'])
  assert.deepEqual(tags, ['#foobar', '#äöü']);
});

test('validateCaptionText: lehnt erfundene Zahlen ab', () => {
  assert.equal(validateCaptionText('3 Millionen Aufrufe garantiert'), null);
});

test('validateCaptionText: lehnt erfundene Studien ab', () => {
  assert.equal(validateCaptionText('Eine Studie zeigt, dass...'), null);
});

test('validateCaptionText: lehnt Clickbait ab', () => {
  assert.equal(validateCaptionText('Werde reich jetzt sofort'), null);
});

test('validateCaptionText: akzeptiert normale Caption', () => {
  assert.equal(validateCaptionText('Das war zu gut 😂'), 'Das war zu gut 😂');
});

test('validateCaptionText: lehnt leeren String ab', () => {
  assert.equal(validateCaptionText(''), null);
  assert.equal(validateCaptionText(null), null);
});

test('isFreeModel: nur :free-Suffix ist erlaubt', () => {
  assert.equal(isFreeModel('meta-llama/llama-3.3-70b-instruct:free'), true);
  assert.equal(isFreeModel('openai/gpt-4'), false);
  assert.equal(isFreeModel('anthropic/claude-3'), false);
  assert.equal(isFreeModel(''), false);
});

test('streamerHashtag: slug → hashtag', () => {
  assert.equal(streamerHashtag('Trymacs'), '#trymacs');
  assert.equal(streamerHashtag(''), null);
  assert.equal(streamerHashtag(null), null);
});
