// Fixed-window rate limiter held only in memory. Keys (client addresses) are never written
// to disk or logs, and windows are dropped once they expire.

export interface RateLimiter {
  readonly allow: (key: string, now?: number) => boolean;
  readonly size: () => number;
}

interface Window {
  readonly start: number;
  readonly count: number;
}

export const nextWindow = (current: Window | undefined, now: number, windowMs: number): Window =>
  current && now - current.start < windowMs
    ? { start: current.start, count: current.count + 1 }
    : { start: now, count: 1 };

export const createRateLimiter = (limit: number, windowMs = 60_000): RateLimiter => {
  const windows = new Map<string, Window>();
  let lastSweep = 0;

  const sweep = (now: number): void => {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const [key, w] of windows) if (now - w.start >= windowMs) windows.delete(key);
  };

  return {
    allow: (key, now = Date.now()) => {
      sweep(now);
      const next = nextWindow(windows.get(key), now, windowMs);
      windows.set(key, next);
      return next.count <= limit;
    },
    size: () => windows.size,
  };
};
