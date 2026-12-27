import { test, expect, type Page } from '@playwright/test';

// Guards against third-party requests that would need consent: Google Fonts
// (now self-hosted) and YouTube (now a click-to-load facade that only
// contacts youtube-nocookie.com after a click).
const BLOCKED_HOSTS = [
	/^fonts\.googleapis\.com$/,
	/^fonts\.gstatic\.com$/,
	/(^|\.)youtube\.com$/,
	/(^|\.)ytimg\.com$/,
	/(^|\.)doubleclick\.net$/,
];

const PAGES = [
	{ name: 'home', path: '/' },
	{ name: 'blog post with video', path: '/blog/nearly-rear-ended-avoiding-emergency-services-in-the-tesla-model-s/' },
];

function collectBlockedRequests(page: Page): string[] {
	const hits: string[] = [];
	page.on('request', (req) => {
		const url = new URL(req.url());
		if (BLOCKED_HOSTS.some((re) => re.test(url.hostname))) hits.push(req.url());
	});
	return hits;
}

async function scrollToBottom(page: Page) {
	await page.evaluate(async () => {
		for (let y = 0; y <= document.body.scrollHeight; y += 400) {
			window.scrollTo(0, y);
			await new Promise((r) => setTimeout(r, 30));
		}
	});
}

for (const { name, path } of PAGES) {
	test(`${name}: no Google Fonts or YouTube requests on load`, async ({ page }) => {
		const hits = collectBlockedRequests(page);
		await page.goto(path, { waitUntil: 'load' });
		// Lazy-loaded iframes/images only fire once scrolled into view.
		await scrollToBottom(page);
		await page.waitForLoadState('networkidle');
		expect(hits).toEqual([]);

		// The self-hosted fonts actually load (look unchanged).
		await page.evaluate(() => document.fonts.ready);
		const families = await page.evaluate(() =>
			[...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/['"]/g, '')),
		);
		expect(families).toContain('IBM Plex Sans');
	});
}

test('video facade loads youtube-nocookie.com only after a click', async ({ page }) => {
	const hits = collectBlockedRequests(page);
	const nocookie: string[] = [];
	await page.route('https://www.youtube-nocookie.com/**', (route) => {
		nocookie.push(route.request().url());
		return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>player</title>' });
	});
	await page.goto(PAGES[1].path);
	const thumb = page.locator('.post-body .video-thumb[data-video-id]').first();
	await expect(thumb).toBeVisible();
	expect(nocookie).toEqual([]);

	await thumb.click();
	const iframe = page.locator('.post-body iframe.video-embed');
	await expect(iframe).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/Sxu_vu71qTw/);
	await expect.poll(() => nocookie.length).toBeGreaterThan(0);
	expect(hits).toEqual([]);
});
