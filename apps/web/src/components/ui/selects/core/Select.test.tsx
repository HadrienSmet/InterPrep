import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/render";

import { Select, SelectOption } from "./Select";

const FEW_OPTIONS: Array<SelectOption> = [
    { label: "Deutsch", value: "de" },
    { label: "English", value: "en" },
    { label: "Français", value: "fr" },
];
const MANY_OPTIONS: Array<SelectOption> = [
    ...FEW_OPTIONS,
    { label: "Español", value: "es" },
    { label: "Italiano", value: "it" },
    { label: "Nederlands", value: "nl" },
    { label: "Polski", value: "pl" },
    { label: "Português", value: "pt" },
    { label: "Română", value: "ro" },
    { label: "Suomi", value: "fi" },
    { label: "Svenska", value: "sv" },
];

const renderSelect = (props: Partial<Parameters<typeof Select>[0]> = {}) => {
    const onChange = vi.fn();
    renderWithProviders(
        <Select
            name="language"
            onChange={onChange}
            options={FEW_OPTIONS}
            {...props}
        />,
        { route: "/en" },
    );

    return ({ combobox: screen.getByRole("combobox"), onChange });
};

describe("Select", () => {
    it("shows the first option when uncontrolled without placeholder, like a native select", () => {
        const { combobox } = renderSelect();

        expect(combobox).toHaveTextContent("Deutsch");
        expect(combobox).toHaveAttribute("aria-expanded", "false");
    });

    it("shows the placeholder while no option is selected", () => {
        const { combobox } = renderSelect({ placeholder: "Add a language", value: "" });

        expect(combobox).toHaveTextContent("Add a language");
    });

    it("opens a listbox and reports the picked value", async () => {
        const user = userEvent.setup();
        const { combobox, onChange } = renderSelect();

        await user.click(combobox);
        expect(combobox).toHaveAttribute("aria-expanded", "true");

        await user.click(screen.getByRole("option", { name: "Français" }));

        expect(onChange).toHaveBeenCalledWith("fr");
        expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
        expect(combobox).toHaveTextContent("Français");
    });

    it("does not report a pick of the option already selected", async () => {
        const user = userEvent.setup();
        const { combobox, onChange } = renderSelect({ defaultValue: "en" });

        await user.click(combobox);
        await user.click(screen.getByRole("option", { name: "English" }));

        expect(onChange).not.toHaveBeenCalled();
    });

    it("only shows the controlled value", async () => {
        const user = userEvent.setup();
        const { combobox, onChange } = renderSelect({ value: "en" });

        await user.click(combobox);
        await user.click(screen.getByRole("option", { name: "Deutsch" }));

        expect(onChange).toHaveBeenCalledWith("de");
        expect(combobox).toHaveTextContent("English");
    });

    it("is usable with the keyboard", async () => {
        const user = userEvent.setup();
        const { combobox, onChange } = renderSelect();

        combobox.focus();
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("listbox")).toBeInTheDocument();

        await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

        expect(onChange).toHaveBeenCalledWith("fr");
        expect(combobox).toHaveFocus();
    });

    it("closes on Escape without picking", async () => {
        const user = userEvent.setup();
        const { combobox, onChange } = renderSelect();

        await user.click(combobox);
        await user.keyboard("{Escape}");

        expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
        expect(onChange).not.toHaveBeenCalled();
    });

    it("closes when clicking outside", async () => {
        const user = userEvent.setup();
        const { combobox } = renderSelect();

        await user.click(combobox);
        await user.click(document.body);

        expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("filters long lists with a case and accent insensitive search", async () => {
        const user = userEvent.setup();
        const { combobox, onChange } = renderSelect({ options: MANY_OPTIONS });

        await user.click(combobox);
        const search = screen.getByRole("searchbox", { name: "Search…" });
        expect(search).toHaveFocus();

        await user.type(search, "FRAN");

        expect(screen.getAllByRole("option").map(option => option.textContent)).toEqual(["Français"]);

        await user.keyboard("{Enter}");
        expect(onChange).toHaveBeenCalledWith("fr");
    });

    it("tells when the search matches nothing", async () => {
        const user = userEvent.setup();
        const { combobox } = renderSelect({ options: MANY_OPTIONS });

        await user.click(combobox);
        await user.type(screen.getByRole("searchbox"), "xyz");

        expect(screen.queryAllByRole("option")).toHaveLength(0);
        expect(screen.getByText("No results")).toBeInTheDocument();
    });

    it("keeps the value in a hidden input named after the select", async () => {
        const user = userEvent.setup();
        const { combobox } = renderSelect({ name: "locale" });

        await user.click(combobox);
        await user.click(screen.getByRole("option", { name: "English" }));

        expect(document.querySelector("input[name=locale]")).toHaveValue("en");
    });

    it("cannot be opened when disabled", async () => {
        const user = userEvent.setup();
        const { combobox } = renderSelect({ disabled: true });

        await user.click(combobox);

        expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
});
