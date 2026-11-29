import test from 'node:test';
import assert from 'node:assert/strict';
import { storePerformance, getClipPerformance, getPerformanceByStreamer, getHypeVsPerformance } from './performance.js';

function mockDb({ perfRows = [], clipRows = [], streamerRows = [], hypeRows = [] }) {
  return {
    prepare: (sql) => {
      // Spezifisch → allgemein prüfen (Hype und Streamer zuerst)
      const isHype = sql.includes('FROM detected_events e');
      const isStreamer = sql.includes('FROM streamers s');
      const isClip = !isHype && !isStreamer && sql.includes('performance_metrics pm');
      return {
        bind: (...params) => {
          const all = async () => {
            if (isHype) return { results: hypeRows };
            if (isStreamer) return { results: streamerRows };
            if (isClip) return { results: clipRows };
            return { results: [] };
          };
          const first = async () => null;
          const run = async () => ({ meta: { last_row_id: perfRows.length + 1 } });
          return { all, first, run };
        },
      };
    },
  };
}

test('storePerformance: speichert Metriken und gibt ID zurück', async () => {
  const { storePerformance } = await import('./performance.js');
  const calls = [];
  const env = {
    DB: {
      prepare: (sql) => {
        if (sql.includes('INSERT INTO performance_metrics')) {
          calls.push(sql);
          return { bind: () => ({ run: async () => ({ meta: { last_row_id: 7 } }) }) };
        }
        return { bind: () => ({ run: async () => ({}), first: async () => null, all: async () => ({ results: [] }) }) };
      },
    },
  };

  const id = await storePerformance(env, {
    zernio_post_id: 'zp-123',
    clip_id: 5,
    fetched_at: '2026-11-27T10:00:00Z',
    views: 1500,
    likes: 200,
    comments: 30,
    shares: 10,
    watch_time_avg: 12.5,
    retention_pct: 55,
  });
  assert.equal(id, 7);
  assert.ok(calls[0].includes('INSERT INTO performance_metrics'));
});

test('getClipPerformance: letzte Messung als Zusammenfassung', async () => {
  const { getClipPerformance } = await import('./performance.js');
  const env = { DB: mockDb({
    clipRows: [{ views: 1500, likes: 200, comments: 30, shares: 10, fetched_at: '2026-11-27T10:00:00Z' }],
  }) };
  const r = await getClipPerformance(env, 5);
  assert.ok(r.summary);
  assert.equal(r.summary.views, 1500);
  assert.equal(r.summary.likes, 200);
});

test('getClipPerformance: ohne Metriken', async () => {
  const { getClipPerformance } = await import('./performance.js');
  const env = { DB: mockDb({ clipRows: [] }) };
  const r = await getClipPerformance(env, 999);
  assert.equal(r.summary, null);
  assert.deepEqual(r.metrics, []);
});

test('getPerformanceByStreamer: gruppiert nach Streamer', async () => {
  const { getPerformanceByStreamer } = await import('./performance.js');
  const env = { DB: mockDb({
    streamerRows: [{ id: 1, display_name: 'Trymacs', total_views: 5000, post_count: 3 }],
  }) };
  const r = await getPerformanceByStreamer(env);
  assert.equal(r.length, 1);
  assert.equal(r[0].display_name, 'Trymacs');
});

test('getHypeVsPerformance: verknüpft Score mit Views', async () => {
  const { getHypeVsPerformance } = await import('./performance.js');
  const env = { DB: mockDb({
    hypeRows: [{ event_id: 1, hype_score: 75, views: 3000, streamer_name: 'Trymacs' }],
  }) };
  const r = await getHypeVsPerformance(env);
  assert.equal(r.length, 1);
  assert.equal(r[0].hype_score, 75);
  assert.equal(r[0].views, 3000);
});
