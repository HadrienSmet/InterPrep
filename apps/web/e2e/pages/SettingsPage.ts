import { expect, type Locator, type Page } from "@playwright/test";

import { EN } from "../support/i18n";

type Translations = typeof EN;

/** Security sections of the settings page (views/settings): password change and recovery key. */
export class SettingsPage {
	readonly passwordSection: Locator;
	readonly passwordError: Locator;
	readonly passwordSuccess: Locator;
	readonly recoveryKeySection: Locator;
	readonly recoveryKeyError: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.passwordSection = page.locator("section").filter({ has: page.getByRole("heading", { name: t.settings.password.title }) });
		this.passwordError = this.passwordSection.getByRole("alert");
		this.passwordSuccess = this.passwordSection.getByRole("status");
		this.recoveryKeySection = page.locator("section").filter({ has: page.getByRole("heading", { name: t.settings.recoveryKey.title, exact: true }) });
		this.recoveryKeyError = this.recoveryKeySection.getByRole("alert");
	}

	async goto(locale = "en") {
		await this.page.goto(`/${locale}/settings`);
	}

	async changePassword(currentPassword: string, newPassword: string, confirmation = newPassword) {
		await this.passwordSection.getByLabel(this.t.settings.password.current, { exact: true }).fill(currentPassword);
		await this.passwordSection.getByLabel(this.t.settings.password.new, { exact: true }).fill(newPassword);
		await this.passwordSection.getByLabel(this.t.settings.password.confirm, { exact: true }).fill(confirmation);
		await this.passwordSection.getByRole("button", { name: this.t.settings.password.submit }).click();
	}

	async replaceRecoveryKey(currentPassword: string) {
		await this.recoveryKeySection.getByLabel(this.t.settings.recoveryKey.current, { exact: true }).fill(currentPassword);
		await this.recoveryKeySection.getByRole("button", { name: this.t.settings.recoveryKey.submit }).click();
	}

	async expectPasswordChanged() {
		// Derives the current and the new keys (Argon2id): slow on a busy machine
		await expect(this.passwordSuccess).toHaveText(this.t.settings.password.success, { timeout: 30_000 });
	}
}
