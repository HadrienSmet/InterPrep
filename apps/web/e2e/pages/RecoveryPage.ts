import { type Locator, type Page } from "@playwright/test";

import { EN } from "../support/i18n";

type Translations = typeof EN;

/** Forgotten password mode of the auth page (views/recovery, `/:locale/auth?mode=recover`). */
export class RecoveryPage {
	readonly email: Locator;
	readonly recoveryKey: Locator;
	readonly newPassword: Locator;
	readonly confirmation: Locator;
	readonly error: Locator;
	readonly submit: Locator;

	constructor(private readonly page: Page, t: Translations = EN) {
		this.email = page.getByLabel(t.auth.email.label, { exact: true });
		this.recoveryKey = page.getByLabel(t.auth.recovery.recoveryKey, { exact: true });
		this.newPassword = page.getByLabel(t.auth.recovery.newPassword, { exact: true });
		this.confirmation = page.getByLabel(t.auth.recovery.confirmPassword, { exact: true });
		this.error = page.getByRole("alert");
		this.submit = page.getByRole("button", { name: t.auth.recovery.submit });
	}

	async goto(locale = "en") {
		await this.page.goto(`/${locale}/auth?mode=recover`);
	}

	async recover(email: string, recoveryKey: string, newPassword: string) {
		await this.email.fill(email);
		await this.recoveryKey.fill(recoveryKey);
		await this.newPassword.fill(newPassword);
		await this.confirmation.fill(newPassword);
		await this.submit.click();
	}
}
