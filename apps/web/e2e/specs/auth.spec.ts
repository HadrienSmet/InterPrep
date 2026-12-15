import { expect, PASSWORD, test } from "../fixtures/test";
import { AuthPage } from "../pages/AuthPage";
import { EN, FR } from "../support/i18n";

test.describe("Authentication", () => {
	test("signing up creates the account and opens the workspace onboarding", async ({ auth, backend, page }) => {
		await auth.gotoSignup();
		await auth.signUp("new.interpreter@leonor.test", PASSWORD);

		// No workspace yet: WorkspaceWrapper sends the user to the creator
		await expect(page).toHaveURL(/\/en\/workspace$/);
		await expect(page.getByText(EN.workspaces.create.title)).toBeVisible();
		expect(backend.users.has("new.interpreter@leonor.test")).toBe(true);
		expect(backend.hasSession()).toBe(true);
	});

	test("signing up rejects an email that is already used", async ({ auth, user }) => {
		await auth.gotoSignup();
		await auth.signUp(user.email, PASSWORD);

		await expect(auth.error).toHaveText(EN.auth.errors.already_exists);
	});

	test("signing in with wrong credentials shows an error", async ({ auth, page, user }) => {
		await auth.gotoSignin();
		await auth.signIn(user.email, "Wrong-passw0rd");

		await expect(auth.error).toHaveText(EN.auth.errors.wrong_credentials);
		await expect(page).toHaveURL(/\/en\/signin$/);
	});

	test("signs in, then signs out and revokes the session", async ({ backend, page, shell, signIn }) => {
		await signIn();
		await expect(shell.navigation("home")).toBeVisible();

		await shell.signOutButton.click();

		await expect(page).toHaveURL(/\/en\/signin$/);
		await expect.poll(() => backend.hasSession()).toBe(false);
		expect(backend.apiRequests("POST", /^\/auth\/logout$/)).toHaveLength(1);

		// The refresh "cookie" is gone: a reload stays signed out
		await page.reload();
		await expect(page).toHaveURL(/\/en\/signin$/);
	});

	test("after a reload the session is locked until the password is typed again", async ({ page, shell, signIn, user }) => {
		await signIn();

		await page.reload();

		// Authenticated through the refresh cookie, but the AES key only lived in memory
		await expect(shell.unlockModal).toBeVisible();
		await shell.unlock(user.password);
		await expect(shell.navigation("home")).toBeVisible();
	});

	test("a wrong password in the lock screen signs the user out", async ({ backend, page, shell, signIn }) => {
		await signIn();
		await page.reload();
		await expect(shell.unlockModal).toBeVisible();

		await shell.unlockPassword.fill("Not-the-passw0rd");
		await shell.unlockModal.getByRole("button", { name: EN.actions.confirm }).click();

		// docs/architecture.md#3: a wrong password ends the session
		await expect(page).toHaveURL(/\/en\/signin$/);
		await expect.poll(() => backend.hasSession()).toBe(false);

		// Signing in again unlocks everything
		await signIn();
		await expect(shell.unlockModal).toBeHidden();
	});

	test("a protected page redirects to the localised sign in page", async ({ page }) => {
		await page.goto("/fr/dictionary");

		await expect(page).toHaveURL(/\/fr\/signin$/);
		await expect(page.getByRole("heading", { name: FR.auth.signin })).toBeVisible();
	});

	// B24: on a device without a stored workspace id, the default workspace must be picked before the protected page
	// is shown (it used to open the workspace creator)
	test("signing in after that redirect goes back to the requested page", async ({ page, user }) => {
		await page.goto("/fr/dictionary");
		await expect(page).toHaveURL(/\/fr\/signin$/);

		await new AuthPage(page, FR).signIn(user.email, user.password);
		await expect(page).toHaveURL(/\/fr\/dictionary$/);
	});
});
