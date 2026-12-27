import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createRateLimiter } from '../src/ratelimit.js';
import { cleanPath, referrerOrigin } from '../src/schema.js';
import { scrollBucket } from '../src/stats.js';
import { summariseUa } from '../src/ua.js';
import { DAY_MS, runPurge } from '../src/purge.js';
import { esc, formatDuration } from '../src/views.js';
import { batch, harness } from './helpers.js';

describe('config', () => {
  it('requires an explicit viewer auth mode', () => {
    expect(() => loadConfig({})).toThrow(/VIEWER_AUTH/);
  });
  it('refuses unauthenticated viewer on a non-loopback interface', () => {
    expect(() => loadConfig({ VIEWER_AUTH: 'none', VIEWER_HOST: '0.0.0.0' })).toThrow(/loopback/);
  });
  it('needs team domain and audience for Cloudflare Access', () => {
    expect(() => loadConfig({ VIEWER_AUTH: 'cf-access' })).toThrow(/CF_ACCESS/);
    const c = loadConfig({
      VIEWER_AUTH: 'cf-access',
      VIEWER_HOST: '0.0.0.0',
      CF_ACCESS_TEAM_DOMAIN: 'https://t.cloudflareaccess.com/',
      CF_ACCESS_AUD: 'x',
    });
    expect(c.viewer.auth).toEqual({ mode: 'cf-access', teamDomain: 't.cloudflareaccess.com', audience: 'x' });
  });
  it('has safe defaults', () => {
    const c = loadConfig({ VIEWER_AUTH: 'none' });
    expect(c.ingest.host).toBe('127.0.0.1');
    expect(c.retentionDays).toBe(30);
    expect(c.ingest.trustProxy).toBe(false);
  });
});

describe('pure helpers', () => {
  it('cleans paths and referrers', () => {
    expect(cleanPath('/a/?q=1#x')).toBe('/a/');
    expect(cleanPath('?q')).toBe('/');
    expect(referrerOrigin('https://milesburton.com/x', ['https://milesburton.com'])).toBeNull();
    expect(referrerOrigin('https://www.google.com/search?q=me', [])).toBe('https://www.google.com');
    expect(referrerOrigin('javascript:alert(1)', [])).toBeNull();
    expect(referrerOrigin('not a url', [])).toBeNull();
  });
  it('summarises user agents', () => {
    expect(
      summariseUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/605.1'),
    ).toEqual({
      browser: 'Safari',
      os: 'iOS',
      device: 'mobile',
    });
    expect(summariseUa('Googlebot/2.1').device).toBe('bot');
    expect(summariseUa(undefined).browser).toBe('Other');
  });
  it('buckets scroll depth', () => {
    expect([0, 24, 25, 74, 99, 100].map(scrollBucket)).toEqual([
      '0-24%',
      '0-24%',
      '25-49%',
      '50-74%',
      '75-99%',
      '100%',
    ]);
  });
  it('escapes HTML and formats durations', () => {
    expect(esc(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
    expect(formatDuration(65_000)).toBe('1m 5s');
    expect(formatDuration(3_700_000)).toBe('1h 1m');
  });
  it('rate limits in fixed windows and forgets old keys', () => {
    const rl = createRateLimiter(1, 1000);
    expect(rl.allow('k', 0)).toBe(true);
    expect(rl.allow('k', 10)).toBe(false);
    expect(rl.allow('k', 1001)).toBe(true);
    rl.allow('other', 1002);
    rl.allow('x', 3000);
    expect(rl.size()).toBe(1);
  });
});

describe('retention', () => {
  it('purges sessions not seen within the retention period, with their chunks', async () => {
    const h = harness();
    await h.post(batch());
    h.clock.now += 10 * DAY_MS;
    await h.post(batch({ sid: 'freshsession00000000', pid: 'freshpage00000000000' }));
    expect(runPurge(h.db, h.clock.now + 25 * DAY_MS, 30)).toBe(1);
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM chunks').get()).toEqual({ n: 1 });
  });
});
