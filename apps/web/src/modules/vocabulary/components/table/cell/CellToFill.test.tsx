import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makeVocabularyTerm } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";

import { CellToFill } from "./CellToFill";

vi.mock("../../../contexts", () => ({
	useVocabulary: () => ({ addTranslation: vi.fn(), automatedTranslations: [] }),
}));
vi.mock("@/modules/colorPanel", () => ({ useColorPanel: () => ({ colorPanel: null }) }));

const renderCell = (isEditable: boolean, translation: string) => renderWithProviders(
	<table>
		<tbody>
			<tr>
				<CellToFill
					isEditable={isEditable}
					locale="fr"
					pdfVocabulary={makeVocabularyTerm({ translations: { fr: translation } })}
				/>
			</tr>
		</tbody>
	</table>,
);

describe("CellToFill", () => {
	it("offers an input for a missing translation in an editable table", () => {
		renderCell(true, "");

		expect(screen.getByRole("textbox")).toBeInTheDocument();
	});

	it("shows no input for a missing translation in a read-only table (nothing would save it)", () => {
		renderCell(false, "");

		expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
	});

	it("shows an existing translation in a read-only table", () => {
		renderCell(false, "changement climatique");

		expect(screen.getByRole("button", { name: /changement climatique/ })).toBeInTheDocument();
	});
});
