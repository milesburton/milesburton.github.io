import type { Db } from './db.js';

// Aggregates for the stats page. Only covers visitors who opted in to recording.

export interface Stats {
  readonly since: number;
  readonly sessions: number;
  readonly visitors: number;
  readonly pageviews: number;
  readonly avgSessionMs: number;
  readonly topPages: readonly {
    readonly path: string;
    readonly views: number;
    readonly avgVisibleMs: number;
    readonly avgScroll: number;
  }[];
  readonly referrers: readonly { readonly referrer: string; readonly sessions: number }[];
  readonly scrollDepth: readonly { readonly bucket: string; readonly views: number }[];
  readonly daily: readonly { readonly day: string; readonly sessions: number; readonly visitors: number }[];
  readonly devices: readonly { readonly device: string; readonly sessions: number }[];
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

export const SCROLL_BUCKETS = ['0-24%', '25-49%', '50-74%', '75-99%', '100%'] as const;

export const scrollBucket = (pct: number): (typeof SCROLL_BUCKETS)[number] =>
  pct >= 100 ? '100%' : pct >= 75 ? '75-99%' : pct >= 50 ? '50-74%' : pct >= 25 ? '25-49%' : '0-24%';

export const computeStats = (db: Db, since: number, limit = 20): Stats => {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS sessions, COUNT(DISTINCT visitor_id) AS visitors,
              COALESCE(AVG(last_seen_at - started_at), 0) AS avg_ms
       FROM sessions WHERE started_at >= ?`,
    )
    .get(since) as Record<string, unknown>;

  const pageviews = num(
    (
      db.prepare('SELECT COUNT(*) AS n FROM pageviews WHERE started_at >= ?').get(since) as Record<
        string,
        unknown
      >
    ).n,
  );

  const topPages = (
    db
      .prepare(
        `SELECT path, COUNT(*) AS views, AVG(visible_ms) AS avg_ms, AVG(max_scroll) AS avg_scroll
         FROM pageviews WHERE started_at >= ? GROUP BY path ORDER BY views DESC, path LIMIT ?`,
      )
      .all(since, limit) as Record<string, unknown>[]
  ).map((r) => ({
    path: String(r.path),
    views: num(r.views),
    avgVisibleMs: Math.round(num(r.avg_ms)),
    avgScroll: Math.round(num(r.avg_scroll)),
  }));

  const referrers = (
    db
      .prepare(
        `SELECT COALESCE(entry_referrer, '(direct or internal)') AS referrer, COUNT(*) AS sessions
         FROM sessions WHERE started_at >= ? GROUP BY referrer ORDER BY sessions DESC, referrer LIMIT ?`,
      )
      .all(since, limit) as Record<string, unknown>[]
  ).map((r) => ({ referrer: String(r.referrer), sessions: num(r.sessions) }));

  const scrolls = db.prepare('SELECT max_scroll FROM pageviews WHERE started_at >= ?').all(since) as {
    max_scroll: number;
  }[];
  const scrollDepth = SCROLL_BUCKETS.map((bucket) => ({
    bucket,
    views: scrolls.filter((r) => scrollBucket(r.max_scroll) === bucket).length,
  }));

  const daily = (
    db
      .prepare(
        `SELECT strftime('%Y-%m-%d', started_at / 1000, 'unixepoch') AS day,
                COUNT(*) AS sessions, COUNT(DISTINCT visitor_id) AS visitors
         FROM sessions WHERE started_at >= ? GROUP BY day ORDER BY day`,
      )
      .all(since) as Record<string, unknown>[]
  ).map((r) => ({ day: String(r.day), sessions: num(r.sessions), visitors: num(r.visitors) }));

  const devices = (
    db
      .prepare(
        'SELECT device, COUNT(*) AS sessions FROM sessions WHERE started_at >= ? GROUP BY device ORDER BY sessions DESC',
      )
      .all(since) as Record<string, unknown>[]
  ).map((r) => ({ device: String(r.device), sessions: num(r.sessions) }));

  return {
    since,
    sessions: num(totals.sessions),
    visitors: num(totals.visitors),
    pageviews,
    avgSessionMs: Math.round(num(totals.avg_ms)),
    topPages,
    referrers,
    scrollDepth,
    daily,
    devices,
  };
};
