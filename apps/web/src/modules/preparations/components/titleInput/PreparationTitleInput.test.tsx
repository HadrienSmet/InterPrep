import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/render";

import { PreparationTitleInput } from "./PreparationTitleInput";

describe("PreparationTitleInput", () => {
	it("keeps every keystroke while the title prop lags behind (header re-rendered later)", async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		renderWithProviders(<PreparationTitleInput onChange={onChange} title="EU" />);

		const input = screen.getByRole("textbox", { name: "Preparation title" });
		await user.type(input, " summit");

		expect(input).toHaveValue("EU summit");
		expect(onChange).toHaveBeenLastCalledWith("EU summit");
	});

	it("follows a title changed elsewhere while it is not focused", () => {
		const { rerender } = renderWithProviders(<PreparationTitleInput onChange={vi.fn()} title="" />);

		rerender(<PreparationTitleInput onChange={vi.fn()} title="Dropped folder" />);

		expect(screen.getByRole("textbox", { name: "Preparation title" })).toHaveValue("Dropped folder");
	});

	it("does not overwrite the typed value with a stale title while focused", async () => {
		const user = userEvent.setup();
		const { rerender } = renderWithProviders(<PreparationTitleInput onChange={vi.fn()} title="" />);

		const input = screen.getByRole("textbox", { name: "Preparation title" });
		await user.type(input, "Abc");
		rerender(<PreparationTitleInput onChange={vi.fn()} title="A" />);

		expect(input).toHaveValue("Abc");
	});
});
