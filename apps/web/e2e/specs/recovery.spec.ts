import { AAD, decryptField } from "../fixtures/crypto";
import { seedPreparation } from "../fixtures/seeds";
import { expect, PASSWORD, test } from "../fixtures/test";
import { RecoveryPage } from "../pages/RecoveryPage";
import { expectSentNowhere } from "../support/encryption";
import { EN } from "../support/i18n";

const EMAIL = "forgetful.interpreter@leonor.test";
const NEW_PASSWORD = "A passphrase chosen after forgetting";
const WORKSPACE = { languages: ["en", "fr"], name: "Geneva conferences", nativeLanguage: "fr" };

test.describe("Account recovery (forgotten password)", () => {
	test("the recovery key sets a new password, keeps the documents readable and is replaced by a new one", async ({ auth, backend, page, preparation, shell }) => {
		const { recoveryKey, workspace } = await backend.seedAccount({ email: EMAIL, password: PASSWORD, workspace: WORKSPACE });
		const title = "Human rights council";
		await seedPreparation(backend, { email: EMAIL, password: PASSWORD, workspace: workspace!, workspaceName: WORKSPACE.name }, { title });
		const recovery = new RecoveryPage(page);

		await auth.gotoSignin();
		await auth.forgotPassword.click();
		await expect(page).toHaveURL(/\/en\/auth\?mode=recover$/);
		// The URL changes before the new form renders: wait for it, or the email lands in the sign in form
		await expect(page.getByRole("heading", { name: EN.auth.recovery.title })).toBeVisible();
		// Typed loosely: lower case, spaces instead of hyphens
		await recovery.recover(EMAIL, recoveryKey.toLowerCase().replace(/-/g, " "), NEW_PASSWORD);

		// Signed in and unlocked, with a new recovery key to save
		await expect(auth.recoveryKeyModal).toContainText(EN.auth.recoveryKey.recoveryNotice, { timeout: 30_000 });
		await expect(auth.recoveryKeyContinue).toBeDisabled();
		const newRecoveryKey = await auth.saveRecoveryKey();
		expect(newRecoveryKey).not.toBe(recoveryKey);
		await expect(page).toHaveURL(/\/en\/home(\?.*)?$/);
		await shell.goTo("preparations");
		await preparation.open(title);
		// The same data key, now wrapped by the new password
		expect(await decryptField(await backend.unwrapKeyOf(EMAIL, NEW_PASSWORD), backend.preparations[0].title, AAD.preparationTitle(backend.preparations[0].id))).toBe(title);

		// A reload unlocks with the new password
		await page.reload();
		await shell.unlock(NEW_PASSWORD);
		await shell.goTo("preparations");
		await preparation.open(title);
		expectSentNowhere(backend, [PASSWORD, NEW_PASSWORD, recoveryKey, newRecoveryKey]);

		// The used recovery key and the old password no longer work
		await shell.signOut();
		await recovery.goto();
		await recovery.recover(EMAIL, recoveryKey, "Yet another long passphrase");
		await expect(recovery.error).toHaveText(EN.auth.errors.recovery_failed, { timeout: 20_000 });
		await auth.gotoSignin();
		await auth.signIn(EMAIL, PASSWORD);
		await expect(auth.error).toHaveText(EN.auth.errors.wrong_credentials, { timeout: 20_000 });
	});

	test("a wrong recovery key is refused with one generic error", async ({ backend, page }) => {
		await backend.seedAccount({ email: EMAIL, password: PASSWORD, workspace: WORKSPACE });
		const recovery = new RecoveryPage(page);
		await recovery.goto();

		// Well formed, but not this account's key
		await recovery.recover(EMAIL, "0000-0000-0000-0000-0000-0000-00", NEW_PASSWORD);

		await expect(recovery.error).toHaveText(EN.auth.errors.recovery_failed, { timeout: 20_000 });
		await expect(page).toHaveURL(/\/en\/auth\?mode=recover$/);
		expect(backend.apiRequests("POST", /^\/auth\/recovery\/start$/)).toHaveLength(1);
		expect(backend.apiRequests("POST", /^\/auth\/recovery\/complete$/)).toHaveLength(0);
		expect(backend.hasSession()).toBe(false);
		expectSentNowhere(backend, [PASSWORD, NEW_PASSWORD]);
	});

	test("a malformed recovery key is refused before any request", async ({ backend, page }) => {
		const recovery = new RecoveryPage(page);
		await recovery.goto();

		await recovery.recover(EMAIL, "ABCD-EFGH", NEW_PASSWORD);

		await expect(page.getByText(EN.auth.errors.invalid_recovery_key)).toBeVisible();
		expect(backend.apiRequests("POST", /^\/auth\/recovery\//)).toHaveLength(0);
	});
});
