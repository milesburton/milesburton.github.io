import { test, expect } from '@playwright/test';
import { orderFeatured } from '../src/lib/featured-order';

const SITE = 'milesburton.github.io';
const tiles = (...repos: string[]) => repos.map((repo) => ({ repo }));
const names = (list: { repo: string }[]) => list.map((p) => p.repo);

test.describe('orderFeatured', () => {
	test('puts pins first in pin order, then the rest by last commit, newest first', () => {
		const projects = tiles('old', 'pin-b', 'new', 'pin-a', 'middle');
		const dates = {
			old: '2026-01-01T00:00:00Z',
			new: '2026-12-01T00:00:00Z',
			middle: '2026-06-01T00:00:00Z',
			// A pin's date must not move it.
			'pin-a': '2020-01-01T00:00:00Z',
			'pin-b': '2026-12-31T00:00:00Z',
		};
		expect(names(orderFeatured(projects, ['pin-a', 'pin-b'], dates, SITE))).toEqual(['pin-a', 'pin-b', 'new', 'middle', 'old']);
	});

	test('puts repos with no known date last, keeping their original order', () => {
		const projects = tiles('unknown-1', 'dated', 'unknown-2');
		expect(names(orderFeatured(projects, [], { dated: '2026-01-01T00:00:00Z', 'unknown-2': null }, SITE))).toEqual([
			'dated',
			'unknown-1',
			'unknown-2',
		]);
	});

	test("never lists the site's own repo, even when pinned", () => {
		const projects = tiles('a', SITE);
		expect(names(orderFeatured(projects, [SITE], { [SITE]: '2026-12-31T00:00:00Z' }, SITE))).toEqual(['a']);
	});

	test('ignores a pin that is not in the featured list', () => {
		expect(names(orderFeatured(tiles('a'), ['missing', 'a'], {}, SITE))).toEqual(['a']);
	});
});

test.describe('homepage featured projects', () => {
	test('shows VETA, the Arduino library and Last Lift, then the rest by last commit', async ({ page }) => {
		await page.goto('/');
		const titles = await page.locator('.featured-card h3').allTextContents();
		// Order follows e2e/fixtures/last-commits.json.
		expect(titles).toEqual([
			'VETA Trading Platform',
			'Arduino Temperature Control Library',
			'Last Lift',
			'Oceanfarer',
			'False Reckoning',
			'Out of Balance',
			'Buggy Racer 2027',
			'Everborough',
			'Skywatch',
			'Mirelight',
			'Hedgerow',
			'Hexus Archive',
			'Checkout Simulator',
			'Ashen Convoy',
			'esheep',
		]);
	});

	test("the site's own repo is not listed on the projects page", async ({ page }) => {
		await page.goto('/projects/');
		await expect(page.locator(`a[href="https://github.com/milesburton/${SITE}"]`)).toHaveCount(0);
	});
});

test('sidebar links to the contact page', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('.sidebar nav a[href="/contact/"]')).toHaveText('Contact');
});

const moved = [
	{ from: 'ski-run', to: 'last-lift' },
	{ from: 'spithead', to: 'oceanfarer' },
];
for (const { from, to } of moved) {
	for (const sub of ['', 'docs/']) {
		test(`the old /${from}/${sub} address redirects to /${to}/${sub}`, async ({ page }) => {
			// The game is a separate Pages site, so stand in for it here.
			await page.route(`**/${to}/**`, (route) => route.fulfill({ contentType: 'text/html', body: 'game' }));
			await page.goto(`/${from}/${sub}index.html?v=1#top`);
			await page.waitForURL(`**/${to}/${sub}?v=1#top`);
		});
	}

	test(`an old link to an inner /${from}/ docs page redirects to the same page of /${to}/`, async ({ page }) => {
		await page.route(`**/${to}/**`, (route) => route.fulfill({ contentType: 'text/html', body: 'game' }));
		await page.goto(`/${from}/docs/guides/developing/?v=1#top`);
		await page.waitForURL(`**/${to}/docs/guides/developing/?v=1#top`);
	});
}

test('an unknown address shows the not found page', async ({ page }) => {
	const response = await page.goto('/no-such-page/');
	expect(response?.status()).toBe(404);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
	await expect(page).toHaveURL(/\/no-such-page\/$/);
});
