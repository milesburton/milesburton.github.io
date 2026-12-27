import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeBody, MAX_INFLATED_BYTES } from '../src/ingest.js';
import { sessionEvents } from '../src/db.js';
import { batch, harness, id, ORIGIN } from './helpers.js';

describe('ingest', () => {
  it('stores a valid batch and returns 204 with CORS for the site origin', async () => {
    const h = harness();
    const res = await h.post(batch());
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(sessionEvents(h.db, id('sess'))).toHaveLength(2);
  });

  it('keeps only the path and the referrer origin, never query strings or IPs', async () => {
    const h = harness();
    await h.post(batch(), { 'cf-connecting-ip': '203.0.113.9' });
    const pv = h.db.prepare('SELECT path, referrer FROM pageviews').get() as Record<string, unknown>;
    expect(pv).toEqual({ path: '/blog/', referrer: 'https://news.ycombinator.com' });
    const dump = JSON.stringify([
      h.db.prepare('SELECT * FROM sessions').all(),
      h.db.prepare('SELECT * FROM pageviews').all(),
    ]);
    expect(dump).not.toContain('203.0.113.9');
    expect(dump).not.toContain('Mozilla');
    const s = h.db.prepare('SELECT browser, os, device FROM sessions').get();
    expect(s).toEqual({ browser: 'Chrome', os: 'Windows', device: 'desktop' });
  });

  it('rejects missing or foreign origins', async () => {
    const h = harness();
    expect((await h.post(batch(), { origin: 'https://evil.example' })).status).toBe(403);
    const noOrigin = await h.ingest.request('/v1/events', { method: 'POST', body: JSON.stringify(batch()) });
    expect(noOrigin.status).toBe(403);
  });

  it('answers CORS preflight for the site origin only', async () => {
    const h = harness();
    const ok = await h.ingest.request('/v1/events', { method: 'OPTIONS', headers: { origin: ORIGIN } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-methods')).toBe('POST');
  });

  it('rejects malformed JSON, unknown fields and bad ids', async () => {
    const h = harness();
    expect((await h.post('{nope')).status).toBe(400);
    expect((await h.post(batch({ extra: 1 }))).status).toBe(400);
    expect((await h.post(batch({ sid: 'short' }))).status).toBe(400);
    expect((await h.post(batch({ events: [{ type: 99, timestamp: 1, data: {} }] }))).status).toBe(400);
  });

  it('caps body size', async () => {
    const h = harness({ MAX_BODY_BYTES: '1000' });
    const big = batch({ events: [{ type: 3, timestamp: 2, data: { pad: 'x'.repeat(2000) } }] });
    expect((await h.post(big)).status).toBe(413);
  });

  it('caps bytes per session', async () => {
    const h = harness({ MAX_SESSION_BYTES: '200' });
    const pad = (seq: number) =>
      batch({
        seq,
        events: [{ type: 3, timestamp: 2 + seq, data: { pad: `${seq}`.repeat(400) + Math.random() } }],
      });
    const results = [];
    for (let seq = 0; seq < 5; seq += 1) results.push((await h.post(pad(seq))).status);
    expect(results).toContain(413);
  });

  it('rate limits per client key in memory', async () => {
    const h = harness({ RATE_PER_MINUTE: '2' });
    const statuses = [];
    for (let seq = 0; seq < 3; seq += 1) statuses.push((await h.post(batch({ seq }))).status);
    expect(statuses).toEqual([204, 204, 429]);
    expect((await h.post(batch({ seq: 9 }), { 'x-test-ip': 'b' })).status).toBe(204);
  });

  it('returns 410 when the kill switch is off', async () => {
    const h = harness({ INGEST_ENABLED: 'false' });
    expect((await h.post(batch())).status).toBe(410);
  });

  it('refuses a pageview id that belongs to another session', async () => {
    const h = harness();
    await h.post(batch());
    expect((await h.post(batch({ sid: id('other'), seq: 1 }))).status).toBe(409);
  });

  it('ignores a replayed sequence number', async () => {
    const h = harness();
    await h.post(batch());
    await h.post(batch());
    expect(sessionEvents(h.db, id('sess'))).toHaveLength(2);
  });

  it('forgets every session for a visitor', async () => {
    const h = harness();
    await h.post(batch());
    await h.post(batch({ sid: id('sess2'), pid: id('page2') }));
    expect((await h.post({ vid: id('visit') }, {}, '/v1/forget')).status).toBe(204);
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM chunks').get()).toEqual({ n: 0 });
  });

  it('accepts gzip-compressed batches', async () => {
    const h = harness();
    const res = await h.ingest.request('/v1/events', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      body: gzipSync(JSON.stringify(batch())),
    });
    expect(res.status).toBe(204);
    expect(sessionEvents(h.db, id('sess'))).toHaveLength(2);
  });

  it('refuses gzip bombs', () => {
    const bomb = gzipSync(Buffer.alloc(MAX_INFLATED_BYTES + 1, 0x20));
    expect(bomb.byteLength).toBeLessThan(64 * 1024);
    expect(decodeBody(bomb)).toBeUndefined();
  });

  it('exposes no viewer or read routes', async () => {
    const h = harness();
    await h.post(batch());
    for (const path of [
      '/',
      '/stats',
      `/sessions/${id('sess')}`,
      `/api/sessions/${id('sess')}/events`,
      '/assets/play.js',
    ]) {
      expect((await h.ingest.request(path)).status, path).toBe(404);
    }
  });
});
