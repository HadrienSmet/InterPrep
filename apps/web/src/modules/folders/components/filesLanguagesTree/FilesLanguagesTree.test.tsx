import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makePdfMetadata } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";

import { FilesLanguagesTreeModal } from "./FilesLanguagesTree";

vi.mock("@/modules/workspace", () => ({ useWorkspaces: () => ({ currentWorkspace: { languages: ["en", "fr"] } }) }));
vi.mock("../../contexts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../contexts")>();

	return ({
		...actual,
		useFoldersManager: () => ({
			folders: { assignLanguageToFiles: vi.fn() },
			foldersStructure: [{ Root: { "speech.pdf": makePdfMetadata("speech.pdf") } }],
			languagesState: actual.LANGUAGES_STATE.OPTIONAL,
			selectedFile: { fileInStructure: null, path: "" },
			setLanguagesState: vi.fn(),
		}),
	});
});

describe("FilesLanguagesTreeModal", () => {
	it.each([
		["/en", "All"],
		["/fr", "Tout"],
	])("labels the select-all checkbox with the translated text, never a raw key (B26, %s)", (route, label) => {
		renderWithProviders(<FilesLanguagesTreeModal />, { route });

		expect(screen.getByLabelText(label)).toBeInTheDocument();
		expect(screen.queryByText("all")).not.toBeInTheDocument();
	});
});
