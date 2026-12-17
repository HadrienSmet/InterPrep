import type { Locator, Page } from "@playwright/test";

import { EN } from "../support/i18n";

type Translations = typeof EN;

/** Onboarding screen creating a workspace (views/workSpaceCreator). */
export class WorkspaceCreatorPage {
	readonly workLanguages: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.workLanguages = page.locator("select[name=work-languages]");
	}

	/**
	 * Step 1: work languages (picked in the select by their autonym, e.g. "Deutsch"),
	 * step 2: the native language among them.
	 */
	async create({ languages, native }: { languages: Array<string>; native: string; }) {
		for (const language of languages) {
			await this.workLanguages.selectOption({ label: language });
		}
		await this.page.getByRole("button", { name: this.t.actions.confirm }).click();
		await this.page.locator(".work-languages__list.active .work-language", { hasText: native }).click();
		await this.page.getByRole("button", { name: this.t.actions.workspaces.create }).click();
	}
}

/**
 * List of workspaces (views/workspaces). Its icon buttons have no accessible name yet,
 * so they are located by their position inside a workspace card.
 */
export class WorkspacesPage {
	readonly cards: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		this.cards = page.locator(".workspace-container");
	}

	card(name: string) {
		return (this.cards.filter({ has: this.page.locator(".workspace-data > p", { hasText: name }) }));
	}

	async rename(currentName: string, newName: string) {
		// While editing, the name is in an input and no longer matches `card(name)`: keep the card by position
		const names = await this.cards.locator(".workspace-data > p").allTextContents();
		const card = this.cards.nth(names.findIndex((name) => name.trim() === currentName));
		await card.locator(".workspace-actions button").nth(1).click();
		await card.getByRole("textbox").fill(newName);
		await card.getByRole("button", { name: this.t.actions.update }).click();
	}
}
