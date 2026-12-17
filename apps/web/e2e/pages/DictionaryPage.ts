import type { Locator, Page } from "@playwright/test";

/** Dictionary view: every vocabulary term of the current workspace. */
export class DictionaryPage {
	readonly rows: Locator;
	/** The table tools (search, Excel export) are icon buttons without accessible name yet */
	readonly exportButton: Locator;

	constructor(page: Page) {
		this.rows = page.locator(".vocabulary-table tbody tr");
		this.exportButton = page.locator(".vocabulary-table-tool").nth(1);
	}

	row(text: string) {
		return (this.rows.filter({ hasText: text }));
	}
}
