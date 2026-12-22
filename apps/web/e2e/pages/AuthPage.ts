import { expect, type Locator, type Page } from "@playwright/test";

import { EN } from "../support/i18n";

type Translations = typeof EN;

/** Sign in / sign up modes of the auth page (views/auth + views/unauth, `/:locale/auth?mode=`). */
export class AuthPage {
	readonly email: Locator;
	readonly password: Locator;
	readonly error: Locator;
	readonly forgotPassword: Locator;
	/** Shown once after signup and after the upgrade of a legacy account */
	readonly recoveryKeyModal: Locator;
	readonly recoveryKey: Locator;
	readonly recoveryKeySaved: Locator;
	readonly recoveryKeyContinue: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.email = page.getByLabel(t.auth.email.label);
		// Exact: the "Show password" toggle next to the field also contains the label
		this.password = page.getByLabel(t.auth.password.label, { exact: true });
		this.error = page.locator(".error-msg");
		this.forgotPassword = page.getByRole("link", { name: t.auth.toRecovery });
		this.recoveryKeyModal = page.locator(".modal").filter({ has: page.getByRole("heading", { name: t.auth.recoveryKey.title }) });
		this.recoveryKey = this.recoveryKeyModal.getByLabel(t.auth.recoveryKey.label, { exact: true });
		this.recoveryKeySaved = this.recoveryKeyModal.getByLabel(t.auth.recoveryKey.confirmation);
		this.recoveryKeyContinue = this.recoveryKeyModal.getByRole("button", { name: t.auth.recoveryKey.continue });
	}

	async gotoSignin(locale = "en") {
		await this.page.goto(`/${locale}/auth?mode=signin`);
	}
	async gotoSignup(locale = "en") {
		await this.page.goto(`/${locale}/auth?mode=signup`);
	}

	async signIn(email: string, password: string) {
		await this.email.fill(email);
		await this.password.fill(password);
		await this.page.getByRole("button", { name: this.t.auth.signingIn }).click();
	}

	/** The sign up form validates the fields on blur, so each field is left before submitting. */
	async signUp(email: string, password: string) {
		await this.email.fill(email);
		await this.email.blur();
		await this.password.fill(password);
		await this.password.blur();
		await this.page.getByRole("button", { name: this.t.auth.signingUp }).click();
	}

	/** Confirms the recovery key modal (it only closes once "I have saved it" is ticked) and returns the key shown. */
	async saveRecoveryKey(): Promise<string> {
		// Signing up / upgrading derives the keys (Argon2id, 64 MiB): slow on a busy machine
		await expect(this.recoveryKeyModal).toBeVisible({ timeout: 20_000 });
		const recoveryKey = (await this.recoveryKey.textContent()) ?? "";
		await this.recoveryKeySaved.check();
		await this.recoveryKeyContinue.click();
		await expect(this.recoveryKeyModal).toBeHidden();

		return (recoveryKey);
	}
}
