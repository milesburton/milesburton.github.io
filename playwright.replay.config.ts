import { defineConfig, devices } from '@playwright/test';

// Session replay switched on. The ingest URL points at a port nothing listens on: each test
// intercepts it with page.route, so no data leaves the browser.
export const INGEST = 'http://127.0.0.1:8799';

export default defineConfig({
	testDir: './e2e-replay',
	forbidOnly: !!process.env.CI,
	reporter: process.env.CI ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report-replay' }]] : 'list',
	webServer: {
		command: `PUBLIC_REPLAY_INGEST_URL=${INGEST} REPOS_FIXTURE=e2e/fixtures/repos.json astro build --config astro.replay-test.config.mjs && astro preview --config astro.replay-test.config.mjs --port 4322`,
		url: 'http://localhost:4322',
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
	},
	use: { baseURL: 'http://localhost:4322' },
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
