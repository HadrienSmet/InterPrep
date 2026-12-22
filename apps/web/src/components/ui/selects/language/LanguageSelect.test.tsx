import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/render";

import { LanguageSelect } from "./LanguageSelect";

const openOptions = async (recommandedItems?: Array<string>) => {
    const user = userEvent.setup();
    renderWithProviders(
        <LanguageSelect
            name="language"
            onChange={vi.fn()}
            recommandedItems={recommandedItems}
        />,
        { route: "/en" },
    );
    await user.click(screen.getByRole("combobox"));

    return (screen.getAllByRole("option"));
};

describe("LanguageSelect", () => {
    it("lists the recommended languages first, followed by a divider", async () => {
        const options = await openOptions(["fr", "en"]);

        expect(options.slice(0, 2).map(option => option.textContent)).toEqual(["Français", "English"]);
        expect(options[1]).toHaveClass("select__option--divider");
        expect(options.filter(option => option.classList.contains("select__option--divider"))).toHaveLength(1);
    });

    it("keeps every language when a recommended one is unknown or repeated", async () => {
        const allLanguages = (await openOptions()).map(option => option.textContent);
        document.body.innerHTML = "";

        const options = (await openOptions(["fr", "not-a-language", "fr"])).map(option => option.textContent);

        expect(options).toHaveLength(allLanguages.length);
        expect(options.filter(label => label === "Français")).toHaveLength(1);
        expect([...options].sort()).toEqual([...allLanguages].sort());
    });

    it("has no divider without recommended languages", async () => {
        const options = await openOptions();

        expect(options.some(option => option.classList.contains("select__option--divider"))).toBe(false);
    });
});
