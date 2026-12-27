import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import type { Authorise } from './access.js';
import type { Config } from './config.js';
import { getSession, listSessions, sessionEvents, sessionPageviews, type Db } from './db.js';
import { noIndex } from './robots.js';
import { computeStats } from './stats.js';
import { playerPage, sessionsPage, statsPage } from './views.js';

// Private viewer app: sessions list, replay and statistics. Listens on its own port and is
// never exposed except through Cloudflare Access (whose JWT is checked here) or loopback.

export interface ViewerDeps {
  readonly db: Db;
  readonly config: Config;
  readonly authorise: Authorise;
  readonly now?: () => number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_ID = /^[A-Za-z0-9_-]{16,64}$/;

// Recorded pages are attacker-controllable (anyone can POST to ingest), so replayed
// content may only load images, styles and fonts from this viewer and the real site, and
// may not run scripts. The replay iframe inherits this policy.
export const contentSecurityPolicy = (siteOrigins: readonly string[]): string => {
  const site = siteOrigins.join(' ');
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' 'unsafe-inline' ${site}`,
    `img-src 'self' data: blob: ${site}`,
    `font-src 'self' data: ${site}`,
    "connect-src 'self'",
    "frame-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
};

const here = dirname(fileURLToPath(import.meta.url));
const playerDist = dirname(createRequire(import.meta.url).resolve('rrweb-player'));

const ASSETS: Readonly<Record<string, { readonly file: string; readonly type: string }>> = {
  'viewer.css': { file: join(here, '..', 'assets', 'viewer.css'), type: 'text/css' },
  'play.js': { file: join(here, '..', 'assets', 'play.js'), type: 'text/javascript' },
  'rrweb-player.css': { file: join(playerDist, 'style.css'), type: 'text/css' },
  'rrweb-player.js': { file: join(playerDist, 'rrweb-player.umd.min.cjs'), type: 'text/javascript' },
};

const loadAssets = (): ReadonlyMap<string, { readonly body: string; readonly type: string }> =>
  new Map(
    Object.entries(ASSETS).map(([name, a]) => [name, { body: readFileSync(a.file, 'utf8'), type: a.type }]),
  );

export const clampDays = (raw: string | undefined, max: number): number => {
  const n = Number(raw ?? 7);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : 7;
};

export const createViewerApp = ({ db, config, authorise, now = Date.now }: ViewerDeps): Hono => {
  const app = new Hono();
  const assets = loadAssets();
  const csp = contentSecurityPolicy(config.viewer.siteOrigins);

  noIndex(app);
  app.get('/healthz', (c) => c.json({ ok: true }));

  app.use('*', async (c, next) => {
    if (!(await authorise({ get: (name) => c.req.header(name) }))) return c.text('Unauthorised', 401);
    await next();
    c.header('Content-Security-Policy', csp);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
  });

  app.get('/', (c) => c.html(sessionsPage(listSessions(db, 200), config.retentionDays)));

  app.get('/stats', (c) => {
    const days = clampDays(c.req.query('days'), config.retentionDays);
    return c.html(statsPage(computeStats(db, now() - days * DAY_MS), days));
  });

  app.get('/sessions/:id', (c) => {
    const id = c.req.param('id');
    const session = SESSION_ID.test(id) ? getSession(db, id) : undefined;
    return session ? c.html(playerPage(session, sessionPageviews(db, id))) : c.text('Not found', 404);
  });

  app.get('/api/sessions/:id/events', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id) || !getSession(db, id)) return c.json({ error: 'not found' }, 404);
    return c.json(sessionEvents(db, id));
  });

  app.get('/assets/:name', (c) => {
    const asset = assets.get(c.req.param('name'));
    return asset ? c.body(asset.body, 200, { 'Content-Type': `${asset.type}; charset=utf-8` }) : c.notFound();
  });

  return app;
};
