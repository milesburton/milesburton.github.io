import { purgeOlderThan, type Db } from './db.js';

export const DAY_MS = 24 * 60 * 60 * 1000;

export const retentionCutoff = (now: number, retentionDays: number): number => now - retentionDays * DAY_MS;

export const runPurge = (db: Db, now: number, retentionDays: number): number =>
  purgeOlderThan(db, retentionCutoff(now, retentionDays));

// Optional heartbeat (e.g. an Uptime Kuma push monitor) so a stalled purge is noticed.
export const pushHeartbeat = async (url: string | undefined, removed: number): Promise<void> => {
  if (!url) return;
  const target = new URL(url);
  target.searchParams.set('status', 'up');
  target.searchParams.set('msg', `purged ${removed}`);
  await fetch(target, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
};
