import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeNote } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";

import { PdfNote } from "./PdfNote";

const updateNoteInHistory = vi.fn();

vi.mock("@/modules/pdf", () => ({
	usePdfHistory: () => ({ updateNoteInHistory }),
	usePdfNotes: () => ({ selectedNote: null, setSelectedNote: vi.fn() }),
}));
vi.mock("@/modules/colorPanel", () => ({ useColorPanel: () => ({ colorPanel: null }) }));
vi.mock("@/modules/folders", () => ({ useFoldersManager: () => ({ isEditable: true }) }));

describe("PdfNote", () => {
	beforeEach(() => {
		updateNoteInHistory.mockReset();
	});

	it("saves a new note when the text area loses focus", async () => {
		const user = userEvent.setup();
		const note = makeNote({ note: "" });
		renderWithProviders(<PdfNote note={note} />);

		await user.type(screen.getByPlaceholderText("Fill the note"), "Budget figures");
		await user.click(document.body);

		expect(updateNoteInHistory).toHaveBeenCalledWith(note.color, note.id, "Budget figures");
	});

	it("saves a new note on Enter", async () => {
		const user = userEvent.setup();
		const note = makeNote({ note: "" });
		renderWithProviders(<PdfNote note={note} />);

		await user.type(screen.getByPlaceholderText("Fill the note"), "Budget{Enter}");

		expect(updateNoteInHistory).toHaveBeenCalledWith(note.color, note.id, "Budget");
	});

	it("starts editing from the current text and does not erase it when left unchanged", async () => {
		const user = userEvent.setup();
		renderWithProviders(<PdfNote note={makeNote({ note: "Check the figures" })} />);

		await user.dblClick(screen.getByRole("button", { name: /Check the figures/ }));
		const textArea = screen.getByPlaceholderText("Fill the note");
		expect(textArea).toHaveValue("Check the figures");

		await user.click(document.body);

		expect(updateNoteInHistory).not.toHaveBeenCalled();
	});
});
