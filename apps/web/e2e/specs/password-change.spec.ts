import { WIRE_FORMATS } from "../fixtures/crypto";
import { seedPreparation } from "../fixtures/seeds";
import { expect, PASSWORD, test } from "../fixtures/test";
import { RecoveryPage } from "../pages/RecoveryPage";
import { SettingsPage } from "../pages/SettingsPage";
import { expectSentNowhere } from "../support/encryption";
import { EN } from "../support/i18n";

const NEW_PASSWORD = "A new passphrase for 2027";

test.describe("Password change and recovery key replacement (settings)", () => {
	test("changing the password: the old one is refused, the new one unlocks and signs in, documents stay readable, no password is sent", async ({ auth, backend, page, preparation, shell, signIn, user }) => {
		const title = "Security council briefing";
		await seedPreparation(backend, user, { title });
		const settings = new SettingsPage(page);
		const keysBefore = backend.users.get(user.email)!.keys!;
		await signIn();

		await shell.goTo("settings");
		await settings.changePassword(user.password, NEW_PASSWORD);
		await settings.expectPasswordChanged();

		// Same data key, new salt and new wrapping; the recovery key is untouched
		const keysAfter = backend.users.get(user.email)!.keys!;
		expect(keysAfter.kdfSalt).not.toBe(keysBefore.kdfSalt);
		expect(keysAfter.wrappedDek).toMatch(WIRE_FORMATS.wrappedDek);
		expect(keysAfter.wrappedDekRecovery).toBe(keysBefore.wrappedDekRecovery);
		expect(Object.keys(JSON.parse(backend.apiRequests("POST", /^\/auth\/password$/)[0].body)).sort())
			.toEqual(["authKey", "currentAuthKey", "kdfParams", "kdfSalt", "wrappedDek"]);

		// A reload unlocks with the new password (the cached key derivation info is the new one)
		await page.reload();
		await shell.unlock(NEW_PASSWORD);
		await shell.goTo("preparations");
		await preparation.open(title);

		// Signed out: the old password is refused, the new one works
		await shell.signOut();
		await auth.signIn(user.email, user.password);
		await expect(auth.error).toHaveText(EN.auth.errors.wrong_credentials, { timeout: 20_000 });
		await auth.signIn(user.email, NEW_PASSWORD);
		// Back to the page the user signed out from (ProtectedRoute remembered it)
		await expect(page).toHaveURL(/\/en\/settings$/, { timeout: 20_000 });
		await shell.goTo("preparations");
		await preparation.open(title);

		expectSentNowhere(backend, [user.password, NEW_PASSWORD]);
	});

	test("a wrong current password shows an error and keeps the session", async ({ backend, page, shell, signIn, user }) => {
		const settings = new SettingsPage(page);
		await signIn();
		await shell.goTo("settings");

		await settings.changePassword("Not-the-current-passw0rd", NEW_PASSWORD);

		await expect(settings.passwordError).toHaveText(EN.settings.wrongCurrentPassword, { timeout: 20_000 });
		await expect(page).toHaveURL(/\/en\/settings$/);
		await expect(shell.unlockModal).toBeHidden();
		expect(backend.hasSession()).toBe(true);
		expect(backend.apiRequests("POST", /^\/auth\/password$/)).toHaveLength(0);
		expect(backend.apiRequests("POST", /^\/auth\/logout$/)).toHaveLength(0);
		expectSentNowhere(backend, [user.password, NEW_PASSWORD, "Not-the-current-passw0rd"]);
	});

	test("a new recovery key is shown once and replaces the previous one", async ({ auth, backend, page, shell }) => {
		const email = "replacing.recovery@leonor.test";
		const { recoveryKey: previousRecoveryKey } = await backend.seedAccount({
			email,
			password: PASSWORD,
			workspace: { languages: ["en", "fr"], name: "Geneva conferences", nativeLanguage: "fr" },
		});
		const settings = new SettingsPage(page);
		await auth.gotoSignin();
		await auth.signIn(email, PASSWORD);
		await expect(page).toHaveURL(/\/en\/home(\?.*)?$/, { timeout: 20_000 });
		await shell.goTo("settings");
		await expect(settings.recoveryKeySection).toContainText(EN.settings.recoveryKey.createdAt.replace(" {{date}}", ""));

		await settings.replaceRecoveryKey(PASSWORD);

		// Same gate as at signup: cannot be dismissed before "I have saved it"
		await expect(auth.recoveryKeyModal).toContainText(EN.auth.recoveryKey.replacementNotice, { timeout: 20_000 });
		await expect(auth.recoveryKeyContinue).toBeDisabled();
		const newRecoveryKey = await auth.saveRecoveryKey();
		expect(newRecoveryKey).not.toBe(previousRecoveryKey);
		expectSentNowhere(backend, [PASSWORD, previousRecoveryKey, newRecoveryKey]);

		// The previous recovery key no longer works
		await shell.signOut();
		const recovery = new RecoveryPage(page);
		await recovery.goto();
		await recovery.recover(email, previousRecoveryKey, NEW_PASSWORD);
		await expect(recovery.error).toHaveText(EN.auth.errors.recovery_failed, { timeout: 20_000 });
		expect(backend.apiRequests("POST", /^\/auth\/recovery\/complete$/)).toHaveLength(0);
	});
});
