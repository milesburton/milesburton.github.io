import { expect, test } from '@playwright/test';

// The default build (no PUBLIC_REPLAY_INGEST_URL, as in CI and the current deploy) must not
// show a banner or load the recorder. The enabled build is covered by e2e-replay/.

test('no consent banner or recorder without an ingest URL', async ({ page }) => {
	const scripts: string[] = [];
	page.on('request', (req) => {
		if (req.resourceType() === 'script') scripts.push(req.url());
	});
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	await expect(page.locator('#replay-consent')).toHaveCount(0);
	expect(scripts.filter((url) => /record|replay|client\./i.test(url))).toEqual([]);
	expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('replay-')))).toEqual([]);
});

test('privacy page says recording is off and offers no controls', async ({ page }) => {
	await page.goto('/privacy/');
	await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
	await expect(page.getByText('Session recording is not switched on at the moment')).toBeVisible();
	await expect(page.locator('#replay-controls')).toHaveCount(0);
});

test('footer links to the privacy page', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('footer a[href="/privacy/"]')).toBeVisible();
});
