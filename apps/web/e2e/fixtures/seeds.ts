import type { FakeBackend, SeedTermParams } from "./fakeBackend";
import { makePdf } from "./pdf";
import type { TestUser } from "./test";

export const SEEDED_FILE = "briefing.pdf";
const GREEN = { kind: "INLINE", value: { b: 0, g: 1, r: 0.2 } } as const;

/** A vocabulary term found on page 1 of SEEDED_FILE, in English, with its French translation. */
export const seededTerm = (text: string, french: string): SeedTermParams => ({
	color: GREEN,
	occurrence: { fileName: SEEDED_FILE, language: "en", pageIndex: 1, text },
	translations: { en: text, fr: french },
});

/**
 * Seeds a saved preparation of `user` (encrypted like the web client stores it) with one English PDF without
 * annotations, and returns the URL opening it in the editor.
 */
export const seedPreparation = async (backend: FakeBackend, user: TestUser, { terms = [], title }: { terms?: Array<SeedTermParams>; title: string; }) => {
	const preparation = await backend.seedPreparation(user.email, user.workspace.id, {
		files: [{ filePath: "", language: "en", name: SEEDED_FILE, pdf: await makePdf() }],
		terms,
		title,
	});

	return ({ preparation, url: `/en/preparations?pid=${preparation.id}&v=folders` });
};
