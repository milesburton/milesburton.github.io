import { expect, test, type Page, type Request } from '@playwright/test';
import { gunzipSync } from 'node:zlib';
import { INGEST } from '../playwright.replay.config';

interface Captured {
	readonly path: string;
	readonly body: Record<string, unknown>;
}

const decode = (req: Request): Record<string, unknown> => {
	const buf = req.postDataBuffer() ?? Buffer.alloc(0);
	const raw = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf;
	return JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
};

// Stand-in for the ingest service: records what the browser sends.
const captureIngest = async (page: Page): Promise<Captured[]> => {
	const captured: Captured[] = [];
	await page.route(`${INGEST}/**`, async (route) => {
		const req = route.request();
		if (req.method() === 'POST') captured.push({ path: new URL(req.url()).pathname, body: decode(req) });
		await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
	});
	return captured;
};

const recorderScripts = (page: Page): string[] => {
	const urls: string[] = [];
	page.on('request', (req) => {
		if (req.resourceType() === 'script' && /record\./.test(req.url())) urls.push(req.url());
	});
	return urls;
};

test('banner offers equal choices and records nothing before a choice', async ({ page }) => {
	const captured = await captureIngest(page);
	const scripts = recorderScripts(page);
	await page.goto('/');
	const banner = page.getByRole('region', { name: 'Can I record your visit?' });
	await expect(banner).toBeVisible();
	const allow = banner.getByRole('button', { name: 'Allow recording' });
	const decline = banner.getByRole('button', { name: 'No thanks' });
	const [a, d] = [await allow.boundingBox(), await decline.boundingBox()];
	expect(Math.abs((a?.height ?? 0) - (d?.height ?? 1))).toBeLessThan(2);
	await page.waitForTimeout(1500);
	expect(captured).toEqual([]);
	expect(scripts).toEqual([]);
});

test('declining hides the banner for good and sends nothing', async ({ page }) => {
	const captured = await captureIngest(page);
	const scripts = recorderScripts(page);
	await page.goto('/');
	await page.getByRole('button', { name: 'No thanks' }).click();
	await expect(page.locator('#replay-consent')).toBeHidden();
	await page.goto('/blog/');
	await expect(page.locator('#replay-consent')).toBeHidden();
	await page.waitForTimeout(1500);
	expect(captured).toEqual([]);
	expect(scripts).toEqual([]);
	expect(await page.evaluate(() => localStorage.getItem('replay-visitor'))).toBeNull();
});

test('allowing records the page with typed text masked', async ({ page }) => {
	const captured = await captureIngest(page);
	await page.goto('/');
	await page.getByRole('button', { name: 'Allow recording' }).click();
	await expect(page.locator('#replay-consent')).toBeHidden();
	await page.evaluate(() => {
		const input = document.createElement('input');
		input.id = 'replay-test-input';
		document.querySelector('main')?.prepend(input);
	});
	await page.locator('#replay-test-input').fill('my secret search');
	await page.mouse.wheel(0, 600);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect.poll(() => captured.filter((c) => c.path === '/v1/events').length, { timeout: 10_000 }).toBeGreaterThan(0);
	await page.waitForTimeout(4500);

	const batches = captured.filter((c) => c.path === '/v1/events').map((c) => c.body);
	const first = batches[0] ?? {};
	expect(first).toMatchObject({ v: 1, seq: 0, page: { path: '/' } });
	expect(String(first.sid)).toMatch(/^[a-f0-9]{32}$/);
	const all = JSON.stringify(batches);
	expect(all).toContain('"type":2'); // full snapshot
	expect(all).not.toContain('my secret search');
	expect(all).not.toContain('secret');
});

test('a Global Privacy Control signal suppresses the banner and recording', async ({ page }) => {
	await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }));
	const captured = await captureIngest(page);
	await page.goto('/');
	await page.waitForTimeout(1000);
	await expect(page.locator('#replay-consent')).toBeHidden();
	expect(captured).toEqual([]);
});

test('withdrawing on the privacy page stops recording and asks the server to forget', async ({ page }) => {
	const captured = await captureIngest(page);
	await page.goto('/');
	await page.getByRole('button', { name: 'Allow recording' }).click();
	await expect.poll(() => page.evaluate(() => localStorage.getItem('replay-visitor'))).toMatch(/^[a-f0-9]{32}$/);
	const vid = await page.evaluate(() => localStorage.getItem('replay-visitor'));
	await page.goto('/privacy/');
	await expect(page.locator('[data-replay-status]')).toHaveText('recording allowed');
	await page.getByRole('button', { name: 'Stop recording and delete my recordings' }).click();
	await expect(page.locator('[data-replay-result]')).toContainText('deleted');
	expect(captured.find((c) => c.path === '/v1/forget')?.body).toEqual({ vid });
	expect(await page.evaluate(() => localStorage.getItem('replay-visitor'))).toBeNull();
	expect(await page.evaluate(() => localStorage.getItem('replay-consent-v1'))).toBe('denied');
});

test('enabling replay leaves the site itself indexable', async ({ page }) => {
	const res = await page.goto('/');
	expect(res?.headers()['x-robots-tag']).toBeUndefined();
	await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
});
