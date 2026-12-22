import { expect, type Locator, type Page } from "@playwright/test";

import { EN } from "../support/i18n";
import { pickOption } from "../support/select";

type Translations = typeof EN;
type Section = keyof Translations["navigation"]["buttons"];

/**
 * Chrome shared by every protected page: navigation and the session lock modal. Sign out and the locale select are on
 * the settings page.
 */
export class AppShell {
	readonly localeSelect: Locator;
	readonly signOutButton: Locator;
	readonly unlockModal: Locator;
	readonly unlockPassword: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.localeSelect = page.locator(".settings").getByRole("combobox");
		this.signOutButton = page.getByRole("button", { name: t.auth.signout });
		this.unlockModal = page.locator(".modal").filter({ has: page.getByRole("heading", { name: t.auth.locked.title }) });
		this.unlockPassword = this.unlockModal.getByRole("textbox");
	}

	navigation(section: Section) {
		return (this.page.getByRole("button", { name: this.t.navigation.buttons[section], exact: true }));
	}
	async goTo(section: Section) {
		await this.navigation(section).click();
	}
	/** Locale select of the settings page: its options are the upper-cased locales ("FR") */
	async selectLocale(locale: string) {
		await pickOption(this.localeSelect, locale.toUpperCase());
	}
	async signOut() {
		await this.goTo("settings");
		await this.signOutButton.click();
	}

	/** Types the password in the session lock modal (shown after every reload) and waits for it to close. */
	async unlock(password: string) {
		await expect(this.unlockModal).toBeVisible();
		await this.unlockPassword.fill(password);
		await this.unlockModal.getByRole("button", { name: this.t.actions.confirm }).click();
		// Unlocking derives the keys (Argon2id for a v2 account, PBKDF2 then the upgrade for a legacy one): slow on a busy machine
		await expect(this.unlockModal).toBeHidden({ timeout: 20_000 });
	}
}
