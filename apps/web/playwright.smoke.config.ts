import { defineConfig, devices } from "@playwright/test";

/** Production hosts: the smoke suite creates accounts and data, it must never run against them */
const PRODUCTION_HOSTS = ["interpreter-app.eu", "www.interpreter-app.eu", "api.interpreter-app.eu"];

const resolveTargetUrl = (variableName: string, defaultUrl: string) => {
	const url = process.env[variableName] || defaultUrl;
	const host = new URL(url).hostname.toLowerCase();
	if (PRODUCTION_HOSTS.includes(host)) {
		throw new Error(`${variableName} points to production (${host}): the smoke suite only runs against staging`);
	}

	return (url.replace(/\/+$/, ""));
};

export const SMOKE_WEB_URL = resolveTargetUrl("SMOKE_WEB_URL", "https://stg.interpreter-app.eu");
/** API the deployed web app talks to (its VITE_API_URL): only used to recognise its responses */
export const SMOKE_API_URL = resolveTargetUrl("SMOKE_API_URL", "https://dev.interpreter-app.eu");

/**
 * Staging smoke test (see docs/development.md#staging-smoke-test): drives the real deployed app (real API, S3 and
 * DeepL) with a throwaway account. Opt-in (`test:smoke`), never part of `test:e2e`.
 */
export default defineConfig({
	testDir: "./e2e/smoke",
	outputDir: "./test-results",
	forbidOnly: !!process.env.CI,
	// The steps share one account and one page: a retry would create a second account
	retries: 0,
	workers: 1,
	// Argon2id (64 MiB) runs several times, plus real S3 uploads and DeepL calls
	timeout: 180_000,
	expect: { timeout: 20_000 },
	reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
	use: {
		baseURL: SMOKE_WEB_URL,
		locale: "en-US",
		screenshot: "only-on-failure",
		timezoneId: "Europe/Paris",
		trace: "retain-on-failure",
		// Only for Playwright-managed contexts: the shared smoke context (e2e/smoke/fixtures.ts) is not recorded
		video: "retain-on-failure",
		viewport: { height: 900, width: 1600 },
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"], viewport: { height: 900, width: 1600 } },
		},
	],
});
