import { test as base, expect } from "@playwright/test";

import { AppShell } from "../pages/AppShell";
import { AuthPage } from "../pages/AuthPage";
import { DictionaryPage } from "../pages/DictionaryPage";
import { PreparationPage } from "../pages/PreparationPage";
import { WorkspaceCreatorPage, WorkspacesPage } from "../pages/WorkspacesPage";

import { FakeBackend, type FakeWorkspace } from "./fakeBackend";

/** Account seeded in the fake backend for a test (with one workspace: English + French, French native). */
export type TestUser = {
	readonly email: string;
	readonly password: string;
	readonly workspace: FakeWorkspace;
	readonly workspaceName: string;
};

type Fixtures = {
	/** Collects the browser console and page errors; attached to the report of a failed test (diagnoses flakes, B27) */
	readonly browserLogs: Array<string>;
	/** In-memory API + S3, fresh for every test (auto: also blocks any real network request) */
	readonly backend: FakeBackend;
	readonly user: TestUser;
	/** Signs `user` in through the sign in form and waits for the home page */
	readonly signIn: () => Promise<void>;

	readonly auth: AuthPage;
	readonly dictionary: DictionaryPage;
	readonly preparation: PreparationPage;
	readonly shell: AppShell;
	readonly workspaceCreator: WorkspaceCreatorPage;
	readonly workspaces: WorkspacesPage;
};

export const PASSWORD = "Interpr3ter!";

export const test = base.extend<Fixtures>({
	browserLogs: [async ({ page }, use, testInfo) => {
		const logs: Array<string> = [];
		page.on("console", (message) => logs.push(`[${message.type()}] ${message.text()}`));
		page.on("pageerror", (error) => logs.push(`[pageerror] ${error.message}`));

		await use(logs);

		if (testInfo.status !== testInfo.expectedStatus && logs.length > 0) {
			await testInfo.attach("browser-console", { body: logs.join("\n"), contentType: "text/plain" });
		}
		// The e2e build carries the production CSP (vite.config.ts): a blocked resource is a regression
		expect(logs.filter((log) => /Content Security Policy/i.test(log)), "the page violated its Content Security Policy").toEqual([]);
	}, { auto: true }],

	backend: [async ({ context }, use) => {
		const backend = new FakeBackend();
		await backend.install(context);

		await use(backend);

		expect(backend.blockedRequests, "the app tried to reach the real network").toEqual([]);
		expect(backend.unhandledRequests, "the app called endpoints the fake backend does not implement").toEqual([]);
	}, { auto: true }],

	user: async ({ backend }, use, testInfo) => {
		const email = `interpreter-${testInfo.workerIndex}-${testInfo.testId}@leonor.test`;
		const workspaceName = "Geneva conferences";
		const { workspace } = await backend.seedAccount({
			email,
			password: PASSWORD,
			workspace: { languages: ["en", "fr"], name: workspaceName, nativeLanguage: "fr" },
		});

		await use({ email, password: PASSWORD, workspace: workspace!, workspaceName });
	},

	signIn: async ({ auth, page, user }, use) => {
		await use(async () => {
			await auth.gotoSignin();
			await auth.signIn(user.email, user.password);
			// Signing in derives the keys (Argon2id with SEED_KDF_PARAMS; a v2 account, so no recovery key modal): slow on a busy machine
			// The home page records its open tab in the query string
			await expect(page).toHaveURL(/\/en\/home(\?.*)?$/, { timeout: 20_000 });
		});
	},

	auth: async ({ page }, use) => use(new AuthPage(page)),
	dictionary: async ({ page }, use) => use(new DictionaryPage(page)),
	preparation: async ({ page }, use) => use(new PreparationPage(page)),
	shell: async ({ page }, use) => use(new AppShell(page)),
	workspaceCreator: async ({ page }, use) => use(new WorkspaceCreatorPage(page)),
	workspaces: async ({ page }, use) => use(new WorkspacesPage(page)),
});

export { expect };
