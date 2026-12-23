import type { Locator, Page } from "@playwright/test";

import { EN } from "../support/i18n";
import { pickOption } from "../support/select";

type Translations = typeof EN;

/** Onboarding screen creating a workspace (views/workSpaceCreator). */
export class WorkspaceCreatorPage {
	readonly workLanguages: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.workLanguages = page.locator(".work-languages").getByRole("combobox");
	}

	/**
	 * Step 1: work languages (picked in the select by their autonym, e.g. "Deutsch"),
	 * step 2: the native language among them.
	 */
	async create({ languages, native }: { languages: Array<string>; native: string; }) {
		for (const language of languages) {
			await pickOption(this.workLanguages, language);
		}
		await this.page.getByRole("button", { name: this.t.actions.confirm }).click();
		await this.page.locator(".work-languages__list.active .work-language", { hasText: native }).click();
		await this.page.getByRole("button", { name: this.t.actions.workspaces.create }).click();
	}
}

/** List of workspaces: first tab of the home page (modules/workspace/components/list), one accordion item each. */
export class WorkspacesPage {
	readonly cards: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.cards = page.locator(".workspaces-list .accordion-item");
	}

	card(name: string) {
		return (this.cards.filter({ has: this.page.locator(".accordion-item__header > p", { hasText: name }) }));
	}

	async rename(currentName: string, newName: string) {
		// While editing, the name is in an input and no longer matches `card(name)`: keep the card by position
		const names = await this.cards.locator(".accordion-item__header > p").allTextContents();
		const card = this.cards.nth(names.findIndex((name) => name.trim() === currentName));
		await card.locator(".accordion-item__header").click();
		await card.getByRole("button", { name: this.t.actions.edit }).click();
		await card.locator(".accordion-item__header").getByRole("textbox").fill(newName);
		await card.getByRole("button", { name: this.t.actions.update }).click();
	}

	/** Deletes a workspace from its card (the button is disabled while it is the only workspace). */
	async deleteWorkspace(name: string) {
		const card = this.card(name);
		await card.locator(".accordion-item__header").click();
		await card.getByRole("button", { name: this.t.actions.delete, exact: true }).click();
	}
}
