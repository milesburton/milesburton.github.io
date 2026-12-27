import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose';
import { describe, expect, it } from 'vitest';
import { accessVerifier, tokenFrom } from '../src/access.js';
import { clampDays } from '../src/viewer.js';
import { batch, harness, id } from './helpers.js';

describe('viewer', () => {
  it('lists sessions, replays events and serves the player assets', async () => {
    const h = harness();
    await h.post(batch());
    const list = await h.viewer.request('/');
    expect(list.status).toBe(200);
    expect(await list.text()).toContain(`/sessions/${id('sess')}`);
    const page = await h.viewer.request(`/sessions/${id('sess')}`);
    expect(await page.text()).toContain(`data-session="${id('sess')}"`);
    const events = await h.viewer.request(`/api/sessions/${id('sess')}/events`);
    expect(((await events.json()) as unknown[]).length).toBe(2);
    for (const asset of ['play.js', 'viewer.css', 'rrweb-player.js', 'rrweb-player.css']) {
      expect((await h.viewer.request(`/assets/${asset}`)).status, asset).toBe(200);
    }
  });

  it('never enables scripts in the replay iframe', async () => {
    const h = harness();
    const js = await (await h.viewer.request('/assets/play.js')).text();
    expect(js).not.toMatch(/UNSAFE_replayCanvas\s*:\s*true/);
    expect(js).not.toContain('allow-scripts');
  });

  it('sends a strict CSP that blocks third-party loads from replayed pages', async () => {
    const h = harness();
    const res = await h.viewer.request('/');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/img-src 'self' data: blob: https:\/\/milesburton\.com/);
    expect(csp).not.toContain('*');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('escapes visitor-supplied values', async () => {
    const h = harness();
    await h.post(batch({ page: { path: '/<script>alert(1)</script>', vw: 1, vh: 1 } }));
    const html = await (await h.viewer.request('/')).text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;');
  });

  it('computes statistics', async () => {
    const h = harness();
    await h.post(batch());
    await h.post(
      batch({
        sid: id('s2'),
        vid: id('v2'),
        pid: id('p2'),
        page: { path: '/', vw: 400, vh: 800 },
        m: { scroll: 100, visibleMs: 20000 },
      }),
    );
    const html = await (await h.viewer.request('/stats?days=7')).text();
    expect(html).toContain('<span>Visits</span><strong>2</strong>');
    expect(html).toContain('<span>Unique visitors</span><strong>2</strong>');
    expect(html).toContain('https://news.ycombinator.com');
    expect(html).toContain('<code>/blog/</code>');
  });

  it('returns 404 for unknown or malformed session ids', async () => {
    const h = harness();
    expect((await h.viewer.request('/sessions/nope')).status).toBe(404);
    expect((await h.viewer.request(`/api/sessions/${id('none')}/events`)).status).toBe(404);
  });

  it('refuses requests the authoriser rejects', async () => {
    const h = harness({}, async () => false);
    for (const path of ['/', '/stats', `/api/sessions/${id('sess')}/events`, '/assets/play.js']) {
      expect((await h.viewer.request(path)).status, path).toBe(401);
    }
  });

  it('clamps the stats window', () => {
    expect(clampDays('400', 30)).toBe(30);
    expect(clampDays('abc', 30)).toBe(7);
    expect(clampDays(undefined, 30)).toBe(7);
  });
});

describe('Cloudflare Access verification', () => {
  const team = 'example.cloudflareaccess.com';
  const aud = 'aud-tag';

  const setup = async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
    const verify = accessVerifier(createLocalJWKSet({ keys: [jwk] }), team, aud);
    const sign = (claims: { iss?: string; aud?: string; exp?: string }) =>
      new SignJWT({})
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(claims.iss ?? `https://${team}`)
        .setAudience(claims.aud ?? aud)
        .setExpirationTime(claims.exp ?? '5m')
        .sign(privateKey);
    return { verify, sign };
  };

  const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n] });

  it('accepts a valid token from the header or the cookie', async () => {
    const { verify, sign } = await setup();
    const t = await sign({});
    expect(await verify(headers({ 'cf-access-jwt-assertion': t }))).toBe(true);
    expect(await verify(headers({ cookie: `a=b; CF_Authorization=${t}` }))).toBe(true);
  });

  it('rejects missing, wrong-audience, wrong-issuer and expired tokens', async () => {
    const { verify, sign } = await setup();
    expect(await verify(headers({}))).toBe(false);
    expect(await verify(headers({ 'cf-access-jwt-assertion': await sign({ aud: 'other' }) }))).toBe(false);
    expect(await verify(headers({ 'cf-access-jwt-assertion': await sign({ iss: 'https://evil' }) }))).toBe(
      false,
    );
    expect(await verify(headers({ 'cf-access-jwt-assertion': await sign({ exp: '-1m' }) }))).toBe(false);
    expect(await verify(headers({ 'cf-access-jwt-assertion': 'garbage' }))).toBe(false);
  });

  it('extracts the token', () => {
    expect(tokenFrom(headers({ cookie: 'CF_Authorization=abc' }))).toBe('abc');
    expect(tokenFrom(headers({}))).toBeUndefined();
  });
});
