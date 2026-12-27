import type { PageviewRow, SessionRow } from './db.js';
import type { Stats } from './stats.js';

// Server-rendered HTML for the viewer. Every value from the database is visitor-supplied
// and goes through `esc`. No inline scripts: the CSP only allows scripts from 'self'.

export const esc = (value: unknown): string =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch,
  );

export const formatDuration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};

const formatTime = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').slice(0, 16);

const formatBytes = (n: number): string =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(0)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;

const layout = (title: string, body: string, head = ''): string => `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | replay</title>
<link rel="stylesheet" href="/assets/viewer.css">
${head}
</head>
<body>
<header><strong>milesburton.com replay</strong>
<nav><a href="/">Sessions</a><a href="/stats">Statistics</a></nav></header>
<main>${body}</main>
<footer>Opted-in visitors only. Recordings are deleted after the retention period.</footer>
</body>
</html>`;

export const sessionsPage = (sessions: readonly SessionRow[], retentionDays: number): string =>
  layout(
    'Sessions',
    `<h1>Sessions</h1>
<p class="muted">${sessions.length} most recent sessions (kept for ${retentionDays} days).</p>
${
  sessions.length === 0
    ? '<p>No recordings yet.</p>'
    : `<table>
<thead><tr><th>Started (UTC)</th><th>Length</th><th>Pages</th><th>Entry page</th><th>Referrer</th><th>Device</th><th>Size</th></tr></thead>
<tbody>
${sessions
  .map(
    (s) => `<tr>
<td><a href="/sessions/${esc(s.id)}">${esc(formatTime(s.started_at))}</a></td>
<td>${esc(formatDuration(s.last_seen_at - s.started_at))}</td>
<td>${esc(s.pages)}</td>
<td><code>${esc(s.entry_path ?? '')}</code></td>
<td>${esc(s.entry_referrer ?? '-')}</td>
<td>${esc(`${s.device}, ${s.browser} on ${s.os}, ${s.viewport_w}x${s.viewport_h}`)}</td>
<td>${esc(formatBytes(s.bytes_total))}</td>
</tr>`,
  )
  .join('\n')}
</tbody></table>`
}`,
  );

export const playerPage = (session: SessionRow, pages: readonly PageviewRow[]): string =>
  layout(
    `Session ${session.id.slice(0, 8)}`,
    `<h1>Session <code>${esc(session.id.slice(0, 8))}</code></h1>
<p class="muted">${esc(formatTime(session.started_at))} UTC, ${esc(session.device)}, ${esc(session.browser)} on ${esc(session.os)}, ${esc(`${session.viewport_w}x${session.viewport_h}`)}</p>
<div id="player" data-session="${esc(session.id)}"></div>
<h2>Pages</h2>
<table><thead><tr><th>Path</th><th>Visible time</th><th>Scroll depth</th></tr></thead><tbody>
${pages
  .map(
    (p) =>
      `<tr><td><code>${esc(p.path)}</code></td><td>${esc(formatDuration(p.visible_ms))}</td><td>${esc(p.max_scroll)}%</td></tr>`,
  )
  .join('\n')}
</tbody></table>`,
    '<link rel="stylesheet" href="/assets/rrweb-player.css">\n<script src="/assets/rrweb-player.js" defer></script>\n<script src="/assets/play.js" defer></script>',
  );

const bar = (value: number, max: number): string =>
  `<span class="bar" style="width:${max > 0 ? Math.round((value / max) * 100) : 0}%"></span>`;

export const statsPage = (stats: Stats, days: number): string => {
  const maxDaily = Math.max(0, ...stats.daily.map((d) => d.sessions));
  const maxScroll = Math.max(0, ...stats.scrollDepth.map((d) => d.views));
  return layout(
    'Statistics',
    `<h1>Statistics</h1>
<p class="muted">Last ${esc(days)} days. Covers only visitors who accepted recording.
<a href="/stats?days=1">1d</a> <a href="/stats?days=7">7d</a> <a href="/stats?days=30">30d</a></p>
<section class="tiles">
<div><span>Visits</span><strong>${esc(stats.sessions)}</strong></div>
<div><span>Unique visitors</span><strong>${esc(stats.visitors)}</strong></div>
<div><span>Page views</span><strong>${esc(stats.pageviews)}</strong></div>
<div><span>Average visit</span><strong>${esc(formatDuration(stats.avgSessionMs))}</strong></div>
</section>
<h2>Visits per day</h2>
<table class="bars"><tbody>
${stats.daily.map((d) => `<tr><td>${esc(d.day)}</td><td>${bar(d.sessions, maxDaily)}</td><td>${esc(d.sessions)} (${esc(d.visitors)} visitors)</td></tr>`).join('\n') || '<tr><td>No data</td></tr>'}
</tbody></table>
<h2>Top pages</h2>
<table><thead><tr><th>Path</th><th>Views</th><th>Average time on page</th><th>Average scroll depth</th></tr></thead><tbody>
${stats.topPages.map((p) => `<tr><td><code>${esc(p.path)}</code></td><td>${esc(p.views)}</td><td>${esc(formatDuration(p.avgVisibleMs))}</td><td>${esc(p.avgScroll)}%</td></tr>`).join('\n')}
</tbody></table>
<h2>Referrers</h2>
<table><thead><tr><th>Referrer (origin only)</th><th>Visits</th></tr></thead><tbody>
${stats.referrers.map((r) => `<tr><td>${esc(r.referrer)}</td><td>${esc(r.sessions)}</td></tr>`).join('\n')}
</tbody></table>
<h2>Scroll depth</h2>
<table class="bars"><tbody>
${stats.scrollDepth.map((s) => `<tr><td>${esc(s.bucket)}</td><td>${bar(s.views, maxScroll)}</td><td>${esc(s.views)} page views</td></tr>`).join('\n')}
</tbody></table>
<h2>Devices</h2>
<table><tbody>
${stats.devices.map((d) => `<tr><td>${esc(d.device)}</td><td>${esc(d.sessions)}</td></tr>`).join('\n')}
</tbody></table>`,
  );
};
