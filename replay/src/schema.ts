import { z } from 'zod';

// Wire format sent by the site's recorder (src/lib/replay/client.ts in the site).
// Strict objects: unknown fields are rejected rather than silently stored.

const id = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

// rrweb event types 0-6 (DomContentLoaded .. Plugin). The data payload is opaque to the
// server: it is only ever replayed inside a sandboxed iframe in the viewer.
const rrwebEvent = z
  .object({
    type: z.number().int().min(0).max(6),
    timestamp: z.number().finite().positive(),
    data: z.unknown(),
  })
  .loose();

export const batchSchema = z.strictObject({
  v: z.literal(1),
  sid: id,
  vid: id,
  pid: id,
  seq: z.number().int().min(0).max(100_000),
  page: z.strictObject({
    path: z.string().min(1).max(512).startsWith('/'),
    ref: z.string().max(1024).optional(),
    vw: z.number().int().min(0).max(20_000),
    vh: z.number().int().min(0).max(20_000),
  }),
  m: z.strictObject({
    scroll: z.number().min(0).max(100),
    visibleMs: z
      .number()
      .int()
      .min(0)
      .max(24 * 60 * 60 * 1000),
  }),
  events: z.array(rrwebEvent).max(5_000),
});

export type Batch = z.infer<typeof batchSchema>;

export const forgetSchema = z.strictObject({ vid: id });

// Query strings and fragments can carry personal data (search terms, tokens), so only the
// path is kept.
export const cleanPath = (path: string): string => path.split(/[?#]/, 1)[0] || '/';

// Only the origin of an external referrer is kept; same-site and malformed referrers
// become null.
export const referrerOrigin = (ref: string | undefined, siteOrigins: readonly string[]): string | null => {
  if (!ref) return null;
  try {
    const { origin, protocol } = new URL(ref);
    if (protocol !== 'https:' && protocol !== 'http:') return null;
    return siteOrigins.includes(origin) ? null : origin;
  } catch {
    return null;
  }
};
