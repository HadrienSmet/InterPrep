import type { Locator, Page } from "@playwright/test";

import { EN } from "../support/i18n";

type Translations = typeof EN;

/** Dictionary view: every vocabulary term of the current workspace. */
export class DictionaryPage {
	readonly rows: Locator;
	readonly exportButton: Locator;

	constructor(page: Page, t: Translations = EN) {
		this.rows = page.locator(".vocabulary-table tbody tr");
		this.exportButton = page.locator(".vocabulary-table-tools").getByRole("button", { name: t.actions.download, exact: true });
	}

	row(text: string) {
		return (this.rows.filter({ hasText: text }));
	}
}
