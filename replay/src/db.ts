import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { UaSummary } from './ua.js';

// All SQL lives here. Functions take the database handle explicitly so callers stay
// pure apart from this boundary.

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  device TEXT NOT NULL,
  browser TEXT NOT NULL,
  os TEXT NOT NULL,
  viewport_w INTEGER NOT NULL,
  viewport_h INTEGER NOT NULL,
  entry_referrer TEXT,
  bytes_total INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_started ON sessions(started_at);
CREATE INDEX IF NOT EXISTS sessions_visitor ON sessions(visitor_id);

CREATE TABLE IF NOT EXISTS pageviews (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  referrer TEXT,
  started_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  visible_ms INTEGER NOT NULL DEFAULT 0,
  max_scroll INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pageviews_session ON pageviews(session_id);
CREATE INDEX IF NOT EXISTS pageviews_started ON pageviews(started_at);

CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  pageview_id TEXT NOT NULL REFERENCES pageviews(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  ts_first INTEGER NOT NULL,
  gz BLOB NOT NULL,
  UNIQUE (pageview_id, seq)
);
`;

export const openDb = (path: string): Db => {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // auto_vacuum must be set before the first table exists; secure_delete overwrites freed
  // pages so purged recordings do not linger in the file.
  db.exec('PRAGMA auto_vacuum = INCREMENTAL;');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
  db.exec(SCHEMA);
  return db;
};

export const dbSizeBytes = (db: Db): number => {
  const row = db
    .prepare('SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()')
    .get() as { size: number } | undefined;
  return row?.size ?? 0;
};

export interface PageviewWrite {
  readonly sessionId: string;
  readonly visitorId: string;
  readonly pageviewId: string;
  readonly seq: number;
  readonly now: number;
  readonly path: string;
  readonly referrer: string | null;
  readonly viewport: { readonly w: number; readonly h: number };
  readonly ua: UaSummary;
  readonly visibleMs: number;
  readonly maxScroll: number;
  readonly events: readonly { readonly timestamp: number }[];
}

export type WriteResult = 'ok' | 'session-full' | 'foreign-pageview';

export const sessionBytes = (db: Db, sessionId: string): number => {
  const row = db.prepare('SELECT bytes_total FROM sessions WHERE id = ?').get(sessionId) as
    { bytes_total: number } | undefined;
  return row?.bytes_total ?? 0;
};

export const writeBatch = (db: Db, w: PageviewWrite, maxSessionBytes: number): WriteResult => {
  const gz = w.events.length > 0 ? gzipSync(JSON.stringify(w.events)) : undefined;
  const size = gz?.byteLength ?? 0;
  if (sessionBytes(db, w.sessionId) + size > maxSessionBytes) return 'session-full';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO sessions (id, visitor_id, started_at, last_seen_at, device, browser, os, viewport_w, viewport_h, entry_referrer)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
    ).run(
      w.sessionId,
      w.visitorId,
      w.now,
      w.now,
      w.ua.device,
      w.ua.browser,
      w.ua.os,
      w.viewport.w,
      w.viewport.h,
      w.referrer,
    );

    const owner = db.prepare('SELECT session_id FROM pageviews WHERE id = ?').get(w.pageviewId) as
      { session_id: string } | undefined;
    if (owner && owner.session_id !== w.sessionId) {
      db.exec('ROLLBACK');
      return 'foreign-pageview';
    }

    db.prepare(
      `INSERT INTO pageviews (id, session_id, path, referrer, started_at, last_seen_at, visible_ms, max_scroll)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_seen_at = excluded.last_seen_at,
         visible_ms = MAX(visible_ms, excluded.visible_ms),
         max_scroll = MAX(max_scroll, excluded.max_scroll)`,
    ).run(w.pageviewId, w.sessionId, w.path, w.referrer, w.now, w.now, w.visibleMs, Math.round(w.maxScroll));

    if (gz) {
      const tsFirst = Math.round(Math.min(...w.events.map((e) => e.timestamp)));
      const inserted = db
        .prepare('INSERT OR IGNORE INTO chunks (pageview_id, seq, ts_first, gz) VALUES (?, ?, ?, ?)')
        .run(w.pageviewId, w.seq, tsFirst, gz);
      if (Number(inserted.changes) > 0) {
        db.prepare('UPDATE sessions SET bytes_total = bytes_total + ? WHERE id = ?').run(size, w.sessionId);
      }
    }
    db.exec('COMMIT');
    return 'ok';
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
};

export const forgetVisitor = (db: Db, visitorId: string): number =>
  Number(db.prepare('DELETE FROM sessions WHERE visitor_id = ?').run(visitorId).changes);

export const purgeOlderThan = (db: Db, cutoff: number): number => {
  const removed = Number(db.prepare('DELETE FROM sessions WHERE last_seen_at < ?').run(cutoff).changes);
  db.exec('PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(TRUNCATE);');
  return removed;
};

export interface SessionRow {
  readonly id: string;
  readonly started_at: number;
  readonly last_seen_at: number;
  readonly device: string;
  readonly browser: string;
  readonly os: string;
  readonly viewport_w: number;
  readonly viewport_h: number;
  readonly entry_referrer: string | null;
  readonly bytes_total: number;
  readonly pages: number;
  readonly entry_path: string | null;
}

export const listSessions = (db: Db, limit: number): readonly SessionRow[] =>
  db
    .prepare(
      `SELECT s.*, COUNT(p.id) AS pages,
              (SELECT path FROM pageviews WHERE session_id = s.id ORDER BY started_at LIMIT 1) AS entry_path
       FROM sessions s LEFT JOIN pageviews p ON p.session_id = s.id
       GROUP BY s.id ORDER BY s.started_at DESC LIMIT ?`,
    )
    .all(limit) as unknown as SessionRow[];

export const getSession = (db: Db, id: string): SessionRow | undefined =>
  db
    .prepare(
      `SELECT s.*, COUNT(p.id) AS pages,
              (SELECT path FROM pageviews WHERE session_id = s.id ORDER BY started_at LIMIT 1) AS entry_path
       FROM sessions s LEFT JOIN pageviews p ON p.session_id = s.id
       WHERE s.id = ? GROUP BY s.id`,
    )
    .get(id) as unknown as SessionRow | undefined;

export interface PageviewRow {
  readonly path: string;
  readonly started_at: number;
  readonly visible_ms: number;
  readonly max_scroll: number;
}

export const sessionPageviews = (db: Db, sessionId: string): readonly PageviewRow[] =>
  db
    .prepare(
      'SELECT path, started_at, visible_ms, max_scroll FROM pageviews WHERE session_id = ? ORDER BY started_at',
    )
    .all(sessionId) as unknown as PageviewRow[];

// Events for a whole session, in recorded order. rrweb copes with several full snapshots
// in one stream, so page navigations replay back to back.
export const sessionEvents = (db: Db, sessionId: string): readonly unknown[] => {
  const rows = db
    .prepare(
      `SELECT c.gz FROM chunks c JOIN pageviews p ON p.id = c.pageview_id
       WHERE p.session_id = ? ORDER BY c.ts_first, c.seq`,
    )
    .all(sessionId) as unknown as { gz: Uint8Array }[];
  const events = rows.flatMap(
    (r) => JSON.parse(gunzipSync(r.gz).toString('utf8')) as { timestamp: number }[],
  );
  return [...events].sort((a, b) => a.timestamp - b.timestamp);
};
