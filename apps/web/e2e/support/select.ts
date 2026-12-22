import type { Locator } from "@playwright/test";

/**
 * Picks an option in the app's `Select` (components/ui/selects): a combobox button opening a listbox rendered in
 * `#portals`, not a native `<select>`, so Playwright's `selectOption` does not apply.
 */
export const pickOption = async (combobox: Locator, label: string) => {
	await combobox.click();
	await combobox.page().getByRole("listbox").getByRole("option", { name: label, exact: true }).click();
};
