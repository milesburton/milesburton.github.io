import { loadConfig, type Config } from '../src/config.js';
import { openDb, type Db } from '../src/db.js';
import { createIngestApp } from '../src/ingest.js';
import { createViewerApp } from '../src/viewer.js';
import type { Authorise } from '../src/access.js';

export const ORIGIN = 'https://milesburton.com';

export const testConfig = (env: Record<string, string> = {}): Config =>
  loadConfig({ VIEWER_AUTH: 'none', DB_PATH: ':memory:', ...env });

export const id = (prefix: string): string => `${prefix}${'x'.repeat(20)}`.slice(0, 24);

export const batch = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1,
  sid: id('sess'),
  vid: id('visit'),
  pid: id('page'),
  seq: 0,
  page: { path: '/blog/?q=secret', ref: 'https://news.ycombinator.com/item?id=1', vw: 1280, vh: 800 },
  m: { scroll: 40, visibleMs: 5000 },
  events: [
    { type: 4, timestamp: 1000, data: { href: 'https://milesburton.com/blog/', width: 1280, height: 800 } },
    { type: 2, timestamp: 1001, data: { node: {} } },
  ],
  ...over,
});

export interface Harness {
  readonly db: Db;
  readonly config: Config;
  readonly ingest: ReturnType<typeof createIngestApp>;
  readonly viewer: ReturnType<typeof createViewerApp>;
  readonly post: (body: unknown, headers?: Record<string, string>, path?: string) => Promise<Response>;
  readonly clock: { now: number };
}

export const harness = (
  env: Record<string, string> = {},
  authorise: Authorise = async () => true,
): Harness => {
  const config = testConfig(env);
  const db = openDb(':memory:');
  const clock = { now: Date.UTC(2026, 11, 27, 12) };
  const ingest = createIngestApp({
    db,
    config,
    now: () => clock.now,
    clientKey: (c) => c.req.header('x-test-ip') ?? 'a',
  });
  const viewer = createViewerApp({ db, config, authorise, now: () => clock.now });
  const post = (body: unknown, headers: Record<string, string> = {}, path = '/v1/events') =>
    Promise.resolve(
      ingest.request(path, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'content-type': 'text/plain',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36',
          ...headers,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
  return { db, config, ingest, viewer, post, clock };
};
