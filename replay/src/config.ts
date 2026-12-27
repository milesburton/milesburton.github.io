// Configuration is read once from the environment and validated; everything downstream
// receives a plain, frozen object.

export type ViewerAuth =
  | { readonly mode: 'none' }
  | { readonly mode: 'cf-access'; readonly teamDomain: string; readonly audience: string };

export interface Config {
  readonly dbPath: string;
  readonly ingest: {
    readonly host: string;
    readonly port: number;
    readonly enabled: boolean;
    readonly allowedOrigins: readonly string[];
    readonly maxBodyBytes: number;
    readonly maxSessionBytes: number;
    readonly maxDbBytes: number;
    readonly trustProxy: boolean;
    readonly ratePerMinute: number;
  };
  readonly viewer: {
    readonly host: string;
    readonly port: number;
    readonly auth: ViewerAuth;
    readonly siteOrigins: readonly string[];
  };
  readonly retentionDays: number;
  readonly purgePushUrl: string | undefined;
}

type Env = Readonly<Record<string, string | undefined>>;

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

const int = (env: Env, key: string, fallback: number): number => {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${key} must be a non-negative integer`);
  return value;
};

const bool = (env: Env, key: string, fallback: boolean): boolean => {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`${key} must be true or false`);
};

const list = (env: Env, key: string, fallback: readonly string[]): readonly string[] => {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
};

const viewerAuth = (env: Env, viewerHost: string): ViewerAuth => {
  const mode = env.VIEWER_AUTH;
  if (mode === 'cf-access') {
    const teamDomain = env.CF_ACCESS_TEAM_DOMAIN;
    const audience = env.CF_ACCESS_AUD;
    if (!teamDomain || !audience) {
      throw new Error('VIEWER_AUTH=cf-access needs CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD');
    }
    return { mode, teamDomain: teamDomain.replace(/^https?:\/\//, '').replace(/\/$/, ''), audience };
  }
  if (mode === 'none') {
    // Without auth the viewer must only be reachable from this machine (a local TLS proxy
    // or an SSH tunnel), never on a LAN or public interface.
    if (!LOOPBACK.has(viewerHost))
      throw new Error('VIEWER_AUTH=none is only allowed with a loopback VIEWER_HOST');
    return { mode };
  }
  throw new Error('VIEWER_AUTH must be set to cf-access or none');
};

export const loadConfig = (env: Env): Config => {
  const viewerHost = env.VIEWER_HOST ?? '127.0.0.1';
  return Object.freeze({
    dbPath: env.DB_PATH ?? './data/replay.db',
    ingest: {
      host: env.INGEST_HOST ?? '127.0.0.1',
      port: int(env, 'INGEST_PORT', 8081),
      enabled: bool(env, 'INGEST_ENABLED', true),
      allowedOrigins: list(env, 'ALLOWED_ORIGINS', [
        'https://milesburton.com',
        'https://www.milesburton.com',
      ]),
      maxBodyBytes: int(env, 'MAX_BODY_BYTES', 256 * 1024),
      maxSessionBytes: int(env, 'MAX_SESSION_BYTES', 5 * 1024 * 1024),
      maxDbBytes: int(env, 'MAX_DB_BYTES', 2 * 1024 * 1024 * 1024),
      trustProxy: bool(env, 'TRUST_PROXY', false),
      ratePerMinute: int(env, 'RATE_PER_MINUTE', 120),
    },
    viewer: {
      host: viewerHost,
      port: int(env, 'VIEWER_PORT', 8082),
      auth: viewerAuth(env, viewerHost),
      siteOrigins: list(env, 'SITE_ORIGINS', ['https://milesburton.com', 'https://www.milesburton.com']),
    },
    retentionDays: int(env, 'RETENTION_DAYS', 30),
    purgePushUrl: env.PURGE_PUSH_URL || undefined,
  });
};
