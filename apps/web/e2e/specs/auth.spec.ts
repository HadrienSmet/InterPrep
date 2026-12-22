import { decryptField, WIRE_FORMATS } from "../fixtures/crypto";
import type { FakeBackend } from "../fixtures/fakeBackend";
import { seedPreparation } from "../fixtures/seeds";
import { expect, PASSWORD, test } from "../fixtures/test";
import { AuthPage } from "../pages/AuthPage";
import { EN, FR } from "../support/i18n";

const NEW_EMAIL = "new.interpreter@leonor.test";

/** G1 (plan key-management): no request of a v2 account carries the password (`from`: index of the first request checked). */
const expectNoPasswordSent = (backend: FakeBackend, password: string, from = 0) => {
	for (const request of backend.requests.slice(from)) {
		expect(request.body, `the password was sent to ${request.method} ${request.path}`).not.toContain(password);
		expect(request.body, `a password field was sent to ${request.method} ${request.path}`).not.toMatch(/"password"/);
	}
};

test.describe("Authentication", () => {
	test("signing up shows the recovery key once, then opens the workspace onboarding, without ever sending the password", async ({ auth, backend, page }) => {
		await auth.gotoSignup();
		await auth.signUp(NEW_EMAIL, PASSWORD);

		// The recovery key cannot be dismissed before the user says it is saved
		await expect(auth.recoveryKeyModal).toBeVisible({ timeout: 20_000 });
		await expect(auth.recoveryKeyContinue).toBeDisabled();
		await page.keyboard.press("Escape");
		await expect(auth.recoveryKeyModal).toBeVisible();
		const recoveryKey = await auth.saveRecoveryKey();
		expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{2}$/);

		// No workspace yet: WorkspaceWrapper sends the user to the creator
		await expect(page).toHaveURL(/\/en\/workspace$/);
		await expect(page.getByText(EN.workspaces.onboarding.title)).toBeVisible();
		expect(backend.hasSession()).toBe(true);
		const stored = backend.users.get(NEW_EMAIL)!;
		expect(stored.keys?.wrappedDek).toMatch(WIRE_FORMATS.wrappedDek);
		expect(stored.password).toBeNull();
		// The wrapped data key opens with the password, in the browser only
		await expect(backend.unwrapKeyOf(NEW_EMAIL, PASSWORD)).resolves.toBeTruthy();
		expectNoPasswordSent(backend, PASSWORD);
		for (const request of backend.requests) {
			expect(request.body, `the recovery key was sent to ${request.method} ${request.path}`).not.toContain(recoveryKey);
		}
	});

	test("signing up refuses a password shorter than 12 characters without calling the API", async ({ auth, backend }) => {
		await auth.gotoSignup();
		await auth.signUp(NEW_EMAIL, "Short-pass1");

		await expect(auth.password.locator("xpath=ancestor::div[contains(@class, 'unauth-input')]")).toContainText(EN.auth.errors.password_too_short);
		expect(backend.apiRequests("POST", /^\/auth\/signup$/)).toHaveLength(0);
	});

	test("a legacy account whose upgrade failed at sign in is upgraded at the next unlock", async ({ auth, backend, page, preparation, shell }) => {
		const email = "legacy.reloader@leonor.test";
		const { workspace } = await backend.seedLegacyAccount({
			email,
			password: PASSWORD,
			workspace: { languages: ["en", "fr"], name: "Legacy conferences", nativeLanguage: "fr" },
		});
		const title = "Legacy council";
		await seedPreparation(backend, { email, password: PASSWORD, workspace: workspace!, workspaceName: "Legacy conferences" }, { title });
		backend.failNext("POST", /^\/auth\/upgrade$/);

		// The failed upgrade is invisible: the session works with the legacy key
		await auth.gotoSignin();
		await auth.signIn(email, PASSWORD);
		await expect(page).toHaveURL(/\/en\/home(\?.*)?$/, { timeout: 20_000 });
		await expect(auth.recoveryKeyModal).toBeHidden();
		expect(backend.users.get(email)!.keys).toBeNull();

		// Reload: the legacy unlock upgrades the account
		await page.reload();
		await shell.unlock(PASSWORD);
		await expect(auth.recoveryKeyModal).toContainText(EN.auth.recoveryKey.upgradeNotice, { timeout: 20_000 });
		await auth.saveRecoveryKey();
		expect(backend.apiRequests("POST", /^\/auth\/upgrade$/)).toHaveLength(2);
		expect(backend.users.get(email)!.keys).not.toBeNull();
		expect(await decryptField(await backend.unwrapKeyOf(email, PASSWORD), backend.preparations[0].title)).toBe(title);
		await shell.goTo("preparations");
		await preparation.open(title);

		// The next unlock is a v2 one: no password
		const firstRequestAfterUpgrade = backend.requests.length;
		await page.reload();
		await shell.unlock(PASSWORD);
		await expect(auth.recoveryKeyModal).toBeHidden();
		expect(backend.apiRequests("POST", /^\/auth\/unlock$/).at(-1)!.body).toContain("authKey");
		expectNoPasswordSent(backend, PASSWORD, firstRequestAfterUpgrade);
	});

	test("signing up rejects an email that is already used", async ({ auth, user }) => {
		await auth.gotoSignup();
		await auth.signUp(user.email, PASSWORD);

		await expect(auth.error).toHaveText(EN.auth.errors.already_exists, { timeout: 20_000 });
		await expect(auth.recoveryKeyModal).toBeHidden();
	});

	test("signing in with wrong credentials shows an error", async ({ auth, page, user }) => {
		await auth.gotoSignin();
		await auth.signIn(user.email, "Wrong-passw0rd");

		await expect(auth.error).toHaveText(EN.auth.errors.wrong_credentials);
		await expect(page).toHaveURL(/\/en\/auth(\?mode=signin)?$/);
	});

	test("signs in, then signs out and revokes the session", async ({ auth, backend, page, shell, signIn, user }) => {
		await signIn();
		await expect(shell.navigation("home")).toBeVisible();
		// A v2 account: no recovery key to show, and the password never left the browser
		await expect(auth.recoveryKeyModal).toBeHidden();
		expect(backend.apiRequests("POST", /^\/auth\/signin$/).map((request) => Object.keys(JSON.parse(request.body)).sort())).toEqual([["authKey", "email"]]);
		expectNoPasswordSent(backend, user.password);

		await shell.signOut();

		await expect(page).toHaveURL(/\/en\/auth(\?mode=signin)?$/);
		await expect.poll(() => backend.hasSession()).toBe(false);
		expect(backend.apiRequests("POST", /^\/auth\/logout$/)).toHaveLength(1);

		// The refresh "cookie" is gone: a reload stays signed out
		await page.reload();
		await expect(page).toHaveURL(/\/en\/auth(\?mode=signin)?$/);
	});

	test("after a reload the session is locked until the password is typed again", async ({ backend, page, shell, signIn, user }) => {
		await signIn();

		await page.reload();

		// Authenticated through the refresh cookie, but the AES key only lived in memory
		await expect(shell.unlockModal).toBeVisible();
		await shell.unlock(user.password);
		await expect(shell.navigation("home")).toBeVisible();
		expect(backend.apiRequests("POST", /^\/auth\/unlock$/).map((request) => Object.keys(JSON.parse(request.body)))).toEqual([["authKey"]]);
		expectNoPasswordSent(backend, user.password);
	});

	test("a new account unlocks after a reload with its password", async ({ auth, backend, page, shell }) => {
		await auth.gotoSignup();
		await auth.signUp(NEW_EMAIL, PASSWORD);
		await auth.saveRecoveryKey();
		await expect(page).toHaveURL(/\/en\/workspace$/);

		await page.reload();

		await shell.unlock(PASSWORD);
		await expect(page.getByText(EN.workspaces.onboarding.title)).toBeVisible();
		await expect(auth.recoveryKeyModal).toBeHidden();
		expectNoPasswordSent(backend, PASSWORD);
	});

	test("a legacy account is upgraded at sign in, keeps its data readable and never sends its password again", async ({ auth, backend, page, preparation, shell }) => {
		const email = "legacy.interpreter@leonor.test";
		const { workspace } = await backend.seedLegacyAccount({
			email,
			password: PASSWORD,
			workspace: { languages: ["en", "fr"], name: "Legacy conferences", nativeLanguage: "fr" },
		});
		const legacyUser = { email, password: PASSWORD, workspace: workspace!, workspaceName: "Legacy conferences" };
		const title = "Legacy council";
		await seedPreparation(backend, legacyUser, { title });

		await auth.gotoSignin();
		await auth.signIn(email, PASSWORD);

		// The upgrade happens during the sign in: the user only has to save the new recovery key
		await expect(auth.recoveryKeyModal).toContainText(EN.auth.recoveryKey.upgradeNotice, { timeout: 20_000 });
		await auth.saveRecoveryKey();
		await expect(page).toHaveURL(/\/en\/home(\?.*)?$/);
		expect(backend.apiRequests("POST", /^\/auth\/upgrade$/)).toHaveLength(1);
		const upgraded = backend.users.get(email)!;
		expect(upgraded.keys).not.toBeNull();
		// The data key did not change (no data rewrite): the wrapped key opens to the legacy key
		const legacyKey = await backend.keyOf(email);
		const unwrapped = await backend.unwrapKeyOf(email, PASSWORD);
		expect(await decryptField(unwrapped, backend.preparations[0].title)).toBe(title);
		expect(await decryptField(legacyKey, backend.preparations[0].title)).toBe(title);

		// Its seeded preparation still opens and is readable
		await shell.goTo("preparations");
		await preparation.open(title);
		await expect(preparation.title).toHaveValue(title);

		// Signing in again is a v2 sign in: no password, no recovery key
		await shell.signOut();
		await expect(page).toHaveURL(/\/en\/auth(\?mode=signin)?$/);
		const firstRequestAfterUpgrade = backend.requests.length;
		await auth.signIn(email, PASSWORD);
		// Back to the page the sign out left (settings)
		await expect(page).toHaveURL(/\/en\/settings$/, { timeout: 20_000 });
		await expect(shell.signOutButton).toBeVisible();
		await expect(auth.recoveryKeyModal).toBeHidden();
		expectNoPasswordSent(backend, PASSWORD, firstRequestAfterUpgrade);
		expect(backend.apiRequests("POST", /^\/auth\/upgrade$/)).toHaveLength(1);
	});

	test("a wrong password in the lock screen signs the user out", async ({ backend, page, shell, signIn }) => {
		await signIn();
		await page.reload();
		await expect(shell.unlockModal).toBeVisible();

		await shell.unlockPassword.fill("Not-the-passw0rd");
		await shell.unlockModal.getByRole("button", { name: EN.actions.confirm }).click();

		// docs/architecture.md#3: a wrong password ends the session
		await expect(page).toHaveURL(/\/en\/auth(\?mode=signin)?$/);
		await expect.poll(() => backend.hasSession()).toBe(false);

		// Signing in again unlocks everything
		await signIn();
		await expect(shell.unlockModal).toBeHidden();
	});

	test("a protected page redirects to the localised auth page, which shows only the sign in modal", async ({ page }) => {
		await page.goto("/fr/dictionary");

		await expect(page).toHaveURL(/\/fr\/auth$/);
		await expect(page.getByRole("heading", { name: FR.auth.signin })).toBeVisible();
		// Nothing behind the modal: no app header, navigation or footer
		await expect(page.locator(".modal")).toHaveCount(1);
		await expect(page.locator("header, nav, footer")).toHaveCount(0);
	});

	// B24: on a device without a stored workspace id, the default workspace must be picked before the protected page
	// is shown (it used to open the workspace creator)
	test("signing in after that redirect goes back to the requested page", async ({ page, user }) => {
		await page.goto("/fr/dictionary");
		await expect(page).toHaveURL(/\/fr\/auth$/);

		await new AuthPage(page, FR).signIn(user.email, user.password);
		await expect(page).toHaveURL(/\/fr\/dictionary$/);
	});

	test("the page a protected page redirected from survives switching modes before signing in", async ({ page, user }) => {
		await page.goto("/fr/dictionary");
		await expect(page).toHaveURL(/\/fr\/auth$/);

		await page.getByRole("link", { name: FR.auth.toSignup }).click();
		await expect(page).toHaveURL(/\/fr\/auth\?mode=signup$/);
		await expect(page.getByRole("heading", { name: FR.auth.signup })).toBeVisible();
		await page.getByRole("link", { name: FR.auth.toSignin }).click();
		await expect(page).toHaveURL(/\/fr\/auth\?mode=signin$/);
		await expect(page.getByRole("heading", { name: FR.auth.signin })).toBeVisible();

		await new AuthPage(page, FR).signIn(user.email, user.password);
		await expect(page).toHaveURL(/\/fr\/dictionary$/, { timeout: 20_000 });
	});

	test("switching modes is part of the history: back returns to the previous mode", async ({ page }) => {
		await page.goto("/en/auth");
		await page.getByRole("link", { name: EN.auth.toRecovery }).click();
		await expect(page.getByRole("heading", { name: EN.auth.recovery.title })).toBeVisible();

		await page.goBack();

		await expect(page).toHaveURL(/\/en\/auth$/);
		await expect(page.getByRole("heading", { name: EN.auth.signin })).toBeVisible();
	});

	for (const [oldPath, newPath, heading] of [
		["/en/signin", "/en/auth?mode=signin", EN.auth.signin],
		["/en/signup", "/en/auth?mode=signup", EN.auth.signup],
		["/en/recover", "/en/auth?mode=recover", EN.auth.recovery.title],
		["/fr/signup", "/fr/auth?mode=signup", FR.auth.signup],
		["/signin", "/en/auth?mode=signin", EN.auth.signin],
		["/signup", "/en/auth?mode=signup", EN.auth.signup],
	]) {
		test(`the old URL ${oldPath} redirects to ${newPath}`, async ({ page }) => {
			await page.goto(oldPath);

			await expect(page).toHaveURL(new RegExp(`${newPath.replace(/[?]/g, "\\?")}$`));
			await expect(page.getByRole("heading", { name: heading })).toBeVisible();
		});
	}
});
