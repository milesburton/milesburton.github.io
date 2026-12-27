import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { gunzipSync } from 'node:zlib';
import type { Config } from './config.js';
import { dbSizeBytes, forgetVisitor, writeBatch, type Db } from './db.js';
import { createRateLimiter } from './ratelimit.js';
import { noIndex } from './robots.js';
import { batchSchema, cleanPath, forgetSchema, referrerOrigin } from './schema.js';
import { summariseUa } from './ua.js';

// Public ingest app. It has no read endpoints at all: recordings can only be read through
// the separate viewer app, which listens on a different port.

export interface IngestDeps {
  readonly db: Db;
  readonly config: Config;
  readonly now?: () => number;
  // Returns the client address used only as an in-memory rate-limit key.
  readonly clientKey: (c: Context) => string;
}

// The recorder gzips batches with CompressionStream (sent as text/plain to avoid a CORS
// preflight), so the body is detected by its magic bytes. maxOutputLength stops a small
// compressed body inflating into something huge.
export const MAX_INFLATED_BYTES = 8 * 1024 * 1024;

export const decodeBody = (body: Uint8Array): unknown => {
  try {
    const raw =
      body[0] === 0x1f && body[1] === 0x8b
        ? gunzipSync(body, { maxOutputLength: MAX_INFLATED_BYTES })
        : Buffer.from(body);
    return JSON.parse(raw.toString('utf8'));
  } catch {
    return undefined;
  }
};

const readBody = async (c: Context): Promise<unknown> =>
  decodeBody(new Uint8Array(await c.req.arrayBuffer()));

export const createIngestApp = ({ db, config, now = Date.now, clientKey }: IngestDeps): Hono => {
  const app = new Hono();
  const limiter = createRateLimiter(config.ingest.ratePerMinute);
  const allowed = new Set(config.ingest.allowedOrigins);

  noIndex(app);
  app.get('/healthz', (c) => c.json({ ok: true, ingest: config.ingest.enabled }));

  app.use('/v1/*', async (c, next) => {
    const origin = c.req.header('origin');
    // Browsers always send Origin on these cross-site POSTs. Non-browser clients can fake
    // it, so this is a filter, not a security boundary; the caps below are.
    if (!origin || !allowed.has(origin)) return c.body(null, 403);
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    if (c.req.method === 'OPTIONS') {
      c.header('Access-Control-Allow-Methods', 'POST');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
      c.header('Access-Control-Max-Age', '86400');
      return c.body(null, 204);
    }
    if (!limiter.allow(clientKey(c))) return c.body(null, 429);
    return next();
  });

  app.use('/v1/*', bodyLimit({ maxSize: config.ingest.maxBodyBytes, onError: (c) => c.body(null, 413) }));

  app.post('/v1/events', async (c) => {
    // 410 tells the recorder to stop for this visit (kill switch).
    if (!config.ingest.enabled) return c.body(null, 410);
    if (dbSizeBytes(db) > config.ingest.maxDbBytes) return c.body(null, 507);

    const parsed = batchSchema.safeParse(await readBody(c));
    if (!parsed.success) return c.body(null, 400);
    const b = parsed.data;

    const result = writeBatch(
      db,
      {
        sessionId: b.sid,
        visitorId: b.vid,
        pageviewId: b.pid,
        seq: b.seq,
        now: now(),
        path: cleanPath(b.page.path),
        referrer: referrerOrigin(b.page.ref, config.viewer.siteOrigins),
        viewport: { w: b.page.vw, h: b.page.vh },
        ua: summariseUa(c.req.header('user-agent')),
        visibleMs: b.m.visibleMs,
        maxScroll: b.m.scroll,
        events: b.events,
      },
      config.ingest.maxSessionBytes,
    );
    if (result === 'session-full') return c.body(null, 413);
    if (result === 'foreign-pageview') return c.body(null, 409);
    return c.body(null, 204);
  });

  app.post('/v1/forget', async (c) => {
    const parsed = forgetSchema.safeParse(await readBody(c));
    if (!parsed.success) return c.body(null, 400);
    forgetVisitor(db, parsed.data.vid);
    return c.body(null, 204);
  });

  app.options('/v1/*', (c) => c.body(null, 204));
  app.notFound((c) => c.body(null, 404));
  return app;
};
