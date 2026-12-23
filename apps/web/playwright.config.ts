import { defineConfig, devices } from "@playwright/test";

import { API_ORIGIN, APP_ORIGIN, S3_ORIGIN } from "./e2e/fixtures/fakeBackend";

const isCI = !!process.env.CI;
const { hostname, port } = new URL(APP_ORIGIN);

/**
 * End-to-end tests of the SPA (see docs/development.md#web-e2e-tests).
 * The app is built with VITE_API_URL pointing to a fake origin and served by `vite preview`; every API / S3 call is
 * answered in-memory by e2e/fixtures/fakeBackend.ts (no backend, database, S3 or DeepL needed).
 */
export default defineConfig({
	testDir: "./e2e/specs",
	outputDir: "./test-results",
	fullyParallel: true,
	forbidOnly: isCI,
	retries: isCI ? 2 : 0,
	// Each test runs Argon2id and pdf.js in its browser: more workers than half the cores only adds contention
	workers: isCI ? 2 : "50%",
	timeout: 60_000,
	expect: { timeout: 10_000 },
	reporter: isCI
		? [["github"], ["html", { open: "never", outputFolder: "playwright-report" }]]
		: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
	use: {
		baseURL: APP_ORIGIN,
		locale: "en-US",
		screenshot: "only-on-failure",
		timezoneId: "Europe/Paris",
		trace: "retain-on-failure",
		viewport: { height: 900, width: 1600 },
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"], viewport: { height: 900, width: 1600 } },
		},
	],
	webServer: {
		// A production build (no dev-server dependency re-optimisation reloads mid-test), in its own folder so `dist/` is untouched
		command: `vite build --outDir dist-e2e --emptyOutDir && vite preview --outDir dist-e2e --host ${hostname} --port ${port} --strictPort`,
		// The build carries the production CSP: its connect-src must allow the fake API and bucket origins
		env: { VITE_API_URL: API_ORIGIN, VITE_S3_URL: S3_ORIGIN },
		reuseExistingServer: !isCI && !!process.env.E2E_REUSE_SERVER,
		stdout: "ignore",
		timeout: 180_000,
		url: APP_ORIGIN,
	},
});
