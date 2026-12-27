import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { authoriserFor } from './access.js';
import { loadConfig, type Config } from './config.js';
import { openDb } from './db.js';
import { createIngestApp } from './ingest.js';
import { DAY_MS, pushHeartbeat, runPurge } from './purge.js';
import { createViewerApp } from './viewer.js';

// Rate-limit key only; never stored or logged. Cf-Connecting-IP is trusted only when the
// service sits behind cloudflared (TRUST_PROXY=true).
const clientKeyFor =
  (config: Config) =>
  (c: Context): string =>
    (config.ingest.trustProxy ? c.req.header('cf-connecting-ip') : undefined) ??
    getConnInfo(c).remote.address ??
    'unknown';

const start = (): void => {
  const config = loadConfig(process.env);
  const db = openDb(config.dbPath);

  const purge = async (): Promise<void> => {
    const removed = runPurge(db, Date.now(), config.retentionDays);
    console.log(`purge: removed ${removed} sessions older than ${config.retentionDays} days`);
    await pushHeartbeat(config.purgePushUrl, removed);
  };
  void purge();
  setInterval(() => void purge(), DAY_MS / 4).unref();

  const ingest = createIngestApp({ db, config, clientKey: clientKeyFor(config) });
  const viewer = createViewerApp({ db, config, authorise: authoriserFor(config.viewer.auth) });

  serve({ fetch: ingest.fetch, hostname: config.ingest.host, port: config.ingest.port }, (i) =>
    console.log(`ingest listening on ${config.ingest.host}:${i.port} (enabled=${config.ingest.enabled})`),
  );
  serve({ fetch: viewer.fetch, hostname: config.viewer.host, port: config.viewer.port }, (i) =>
    console.log(`viewer listening on ${config.viewer.host}:${i.port} (auth=${config.viewer.auth.mode})`),
  );

  const stop = (): void => {
    db.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
};

start();
