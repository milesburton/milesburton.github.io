import { describe, expect, it } from 'vitest';
import { ROBOTS_TXT } from '../src/robots.js';
import { batch, harness, id } from './helpers.js';

const NOINDEX = 'noindex, nofollow, noarchive';

describe('replay hosts are never indexed', () => {
  it('ingest serves a disallow-all robots.txt and noindex on every response', async () => {
    const h = harness();
    const robots = await h.ingest.request('/robots.txt');
    expect(robots.status).toBe(200);
    expect(await robots.text()).toBe(ROBOTS_TXT);
    for (const res of [
      robots,
      await h.ingest.request('/healthz'),
      await h.ingest.request('/nope'),
      await h.post(batch()),
    ]) {
      expect(res.headers.get('x-robots-tag')).toBe(NOINDEX);
    }
  });

  it('viewer serves robots.txt without login and noindex even on 401s', async () => {
    const h = harness({}, async () => false);
    const robots = await h.viewer.request('/robots.txt');
    expect(robots.status).toBe(200);
    expect(await robots.text()).toBe(ROBOTS_TXT);
    for (const path of ['/robots.txt', '/healthz', '/', `/api/sessions/${id('sess')}/events`]) {
      expect((await h.viewer.request(path)).headers.get('x-robots-tag'), path).toBe(NOINDEX);
    }
  });
});
