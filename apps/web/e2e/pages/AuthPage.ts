import type { Locator, Page } from "@playwright/test";

import { EN } from "../support/i18n";

type Translations = typeof EN;

/** Sign in / sign up screens (views/unauth). */
export class AuthPage {
	readonly email: Locator;
	readonly password: Locator;
	readonly error: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.email = page.getByLabel(t.auth.email.label);
		// Exact: the "Show password" toggle next to the field also contains the label
		this.password = page.getByLabel(t.auth.password.label, { exact: true });
		this.error = page.locator(".error-msg");
	}

	async gotoSignin(locale = "en") {
		await this.page.goto(`/${locale}/signin`);
	}
	async gotoSignup(locale = "en") {
		await this.page.goto(`/${locale}/signup`);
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
}
