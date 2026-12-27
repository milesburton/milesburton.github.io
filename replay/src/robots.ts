import type { Hono } from 'hono';

// Neither host should ever appear in a search index. Registered before anything else so
// every response, including 401s and 404s, carries the header.
export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

export const noIndex = (app: Hono): void => {
  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  });
  app.get('/robots.txt', (c) => c.text(ROBOTS_TXT));
};
