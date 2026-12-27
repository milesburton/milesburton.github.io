# replay

Consent-gated session replay and visitor statistics for milesburton.com. This folder is a
separate Node service; it is **not** part of the Astro build and is never deployed to GitHub
Pages (Pages only publishes `dist/`).

```
browser (milesburton.com)                        replay host (homelab)
  banner -> "Allow recording"                    ┌─────────────────────────────────┐
  rrweb recorder (masked inputs)  ── HTTPS ──>   │ ingest  :8081  POST /v1/events  │  public, via
  gzip batches, text/plain                       │                POST /v1/forget  │  Cloudflare Tunnel
                                                 │ viewer  :8082  sessions, replay │  Cloudflare Access
                                                 │                statistics       │  (JWT checked here)
                                                 │ SQLite, 30-day purge            │
                                                 └─────────────────────────────────┘
```

## How it stays private

- **Nothing happens without consent.** The site only includes the banner when it is built with
  `PUBLIC_REPLAY_INGEST_URL` (the deploy workflow reads the repository variable
  `REPLAY_INGEST_URL`; unset means no banner and no recorder). The recorder is downloaded only
  after "Allow recording". Do Not Track and Global Privacy Control count as a refusal.
- **Inputs are masked in the browser** (`maskAllInputs`, plus `contenteditable` and
  `[data-replay-mask]`); iframes, canvas and media are not recorded.
- **No IP addresses or full user agents are stored.** The client address is used only as an
  in-memory rate-limit key. Paths lose their query strings; referrers are reduced to an origin.
- **30-day retention.** Sessions not seen for `RETENTION_DAYS` are deleted every 6 hours, with
  `secure_delete` and a WAL checkpoint so data does not linger in the file.
- **Visitors can delete their recordings** from `/privacy/` (`POST /v1/forget` with the random
  visitor id held in their browser).

## Two apps, two ports

`src/ingest.ts` and `src/viewer.ts` are separate Hono apps on separate ports. The ingest app
has no read routes at all (tested), so a public route to it can never expose recordings.

The viewer must be started with an explicit `VIEWER_AUTH`:

- `cf-access`: every request must carry a valid Cloudflare Access JWT (signature from the
  team's keys, `aud`, `iss`, `exp`). Requests that reach the origin without passing Access are
  refused with 401.
- `none`: only allowed with a loopback `VIEWER_HOST` (behind a local TLS proxy).

Recorded pages are visitor-supplied content, so the viewer replays them in an iframe sandboxed
without scripts and sends a CSP that blocks scripts and any image, style or font that is not
from the viewer or the site itself.

Both apps serve a disallow-all `robots.txt` and send `X-Robots-Tag: noindex, nofollow,
noarchive` on every response, 401s and 404s included. This applies only to the replay hosts;
milesburton.com itself stays crawlable (checked in `e2e-replay/`).

## Limits

| Setting                | Default        | What happens                      |
| ---------------------- | -------------- | --------------------------------- |
| `MAX_BODY_BYTES`       | 256 KB         | larger request: 413               |
| inflated body          | 8 MB           | gzip bomb: 400                    |
| `MAX_SESSION_BYTES`    | 5 MB           | session full: 413, recorder stops |
| `MAX_DB_BYTES`         | 2 GB           | 507                               |
| `RATE_PER_MINUTE`      | 120 per client | 429                               |
| `INGEST_ENABLED=false` |                | 410, recorder stops (kill switch) |

The Origin check (`ALLOWED_ORIGINS`) only filters browsers; the caps and a Cloudflare rate
rule are what protect the service from scripted abuse.

## Develop

Node 24 or later (uses the built-in `node:sqlite`).

```bash
npm ci
npm run check          # typecheck, lint, format check, tests
VIEWER_AUTH=none ALLOWED_ORIGINS=http://localhost:4322 SITE_ORIGINS=http://localhost:4322 \
  INGEST_PORT=8799 npm run dev
```

Then, from the repository root, build the site with replay switched on and open it:

```bash
PUBLIC_REPLAY_INGEST_URL=http://127.0.0.1:8799 npx astro build --config astro.replay-test.config.mjs
npx astro preview --config astro.replay-test.config.mjs --port 4322
```

The viewer is at http://127.0.0.1:8082. `npm run test:replay` (repository root) runs the
browser tests for the banner and recorder.

## Deploy

`deploy/` has the systemd unit, an example environment file and an example Caddyfile. The
homelab deployment (host, tunnel routes, Access policy) is documented in the homelab docs, not
here.

## Screenshots

| Banner                                                     | Viewer                                           |
| ---------------------------------------------------------- | ------------------------------------------------ |
| ![Consent banner](docs/screenshots/banner-desktop.png)     | ![Replay](docs/screenshots/viewer-player.png)    |
| ![Privacy controls](docs/screenshots/privacy-controls.png) | ![Statistics](docs/screenshots/viewer-stats.png) |
