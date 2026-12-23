import { randomBytes } from "node:crypto";

import { test as base, expect, type Page } from "@playwright/test";

import { AppShell } from "../pages/AppShell";
import { AuthPage } from "../pages/AuthPage";
import { DictionaryPage } from "../pages/DictionaryPage";
import { PreparationPage } from "../pages/PreparationPage";
import { RecoveryPage } from "../pages/RecoveryPage";
import { SettingsPage } from "../pages/SettingsPage";
import { WorkspaceCreatorPage, WorkspacesPage } from "../pages/WorkspacesPage";

/** Body of a request sent by the browser (latin1, so binary uploads stay byte-for-byte comparable) */
type RecordedRequest = {
	readonly body: string;
	readonly method: string;
	/** Origin + path only: presigned S3 URLs carry a signature in their query string */
	readonly url: string;
};

/** Throwaway account of the run. Its password and recovery key change during the run (steps 7 and 8). */
export type SmokeAccount = {
	readonly email: string;
	readonly initialPassword: string;
	/** Every password and recovery key created so far: none of them may ever appear in a request body */
	readonly secrets: Array<string>;
	readonly rememberSecret: (secret: string) => void;
};

/**
 * One browser context and page shared by every step of the run: the session (refresh cookie) and the data key (memory
 * only) must survive from one step to the next, so the steps cannot get Playwright's fresh page per test.
 */
type SmokeSession = {
	readonly browserLogs: Array<string>;
	readonly page: Page;
	readonly requests: Array<RecordedRequest>;
};

type WorkerFixtures = {
	readonly account: SmokeAccount;
	readonly session: SmokeSession;
};

type TestFixtures = {
	/** Per step (auto): no Content Security Policy violation, no password or recovery key in any request body */
	readonly stepChecks: void;

	readonly auth: AuthPage;
	readonly dictionary: DictionaryPage;
	readonly preparation: PreparationPage;
	readonly recovery: RecoveryPage;
	readonly settings: SettingsPage;
	readonly shell: AppShell;
	readonly workspaceCreator: WorkspaceCreatorPage;
	readonly workspaces: WorkspacesPage;
};

/** Every smoke account matches `smoke-%@smoke.interpreter-app.eu`: the pattern e2e/smoke/cleanup.sql deletes */
const createSmokeEmail = () => {
	const runId = process.env.GITHUB_RUN_ID ? process.env.GITHUB_RUN_ID : `local-${Date.now()}`;

	return (`smoke-${runId}-${randomBytes(4).toString("hex")}@smoke.interpreter-app.eu`);
};

export const createSmokePassword = () => `smoke ${randomBytes(12).toString("base64url")} passphrase`;

export const test = base.extend<TestFixtures, WorkerFixtures>({
	// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixture dependencies from this destructuring
	account: [async ({}, use) => {
		const initialPassword = createSmokePassword();
		const secrets = [initialPassword];

		await use({
			email: createSmokeEmail(),
			initialPassword,
			rememberSecret: (secret) => {
				secrets.push(secret);
			},
			secrets,
		});
	}, { scope: "worker" }],

	session: [async ({ browser }, use, workerInfo) => {
		const { baseURL, deviceScaleFactor, locale, timezoneId, userAgent, viewport } = workerInfo.project.use;
		// Playwright records traces and failure screenshots of this context too (it covers already open contexts)
		const context = await browser.newContext({ baseURL, deviceScaleFactor, locale, timezoneId, userAgent, viewport });
		const browserLogs: Array<string> = [];
		const requests: Array<RecordedRequest> = [];

		context.on("console", (message) => browserLogs.push(`[${message.type()}] ${message.text()}`));
		context.on("weberror", (error) => browserLogs.push(`[pageerror] ${error.error().message}`));
		context.on("request", (request) => {
			const body = request.postDataBuffer();
			if (!body) return;

			const url = new URL(request.url());
			requests.push({ body: body.toString("latin1"), method: request.method(), url: `${url.origin}${url.pathname}` });
		});

		await use({ browserLogs, page: await context.newPage(), requests });

		await context.close();
	}, { scope: "worker" }],

	page: async ({ session }, use) => use(session.page),

	stepChecks: [async ({ account, session }, use, testInfo) => {
		const firstLogIndex = session.browserLogs.length;

		await use();

		const logs = session.browserLogs.slice(firstLogIndex);
		if (testInfo.status !== testInfo.expectedStatus && logs.length > 0) {
			await testInfo.attach("browser-console", { body: logs.join("\n"), contentType: "text/plain" });
		}
		// The deployed build carries the production CSP: a blocked resource is a regression
		expect(logs.filter((log) => /Content Security Policy/i.test(log)), "the page violated its Content Security Policy").toEqual([]);

		// Booleans only: a failure message must never print a password or a recovery key
		for (const request of session.requests) {
			const where = `${request.method} ${request.url}`;
			expect(account.secrets.some((secret) => request.body.includes(secret)), `a password or recovery key was sent to ${where}`).toBe(false);
			expect(/"password"/.test(request.body), `a password field was sent to ${where}`).toBe(false);
		}
	}, { auto: true }],

	auth: async ({ page }, use) => use(new AuthPage(page)),
	dictionary: async ({ page }, use) => use(new DictionaryPage(page)),
	preparation: async ({ page }, use) => use(new PreparationPage(page)),
	recovery: async ({ page }, use) => use(new RecoveryPage(page)),
	settings: async ({ page }, use) => use(new SettingsPage(page)),
	shell: async ({ page }, use) => use(new AppShell(page)),
	workspaceCreator: async ({ page }, use) => use(new WorkspaceCreatorPage(page)),
	workspaces: async ({ page }, use) => use(new WorkspacesPage(page)),
});

export { expect };
