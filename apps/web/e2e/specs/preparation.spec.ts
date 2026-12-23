import { AAD, decodeStoredActions, decryptField, decryptPdfBytes } from "../fixtures/crypto";
import { makePdf } from "../fixtures/pdf";
import { expect, test } from "../fixtures/test";
import { expectNothingInClear } from "../support/encryption";

const TITLE = "Climate summit briefing notes";
const FILE_NAME = "un-climate-report.pdf";
const NOTE = "Ask the speaker about the 2030 figures";
const TERM = "carbon neutrality";

test.describe("Preparation editor", () => {
	test.beforeEach(async ({ shell, signIn }) => {
		await signIn();
		await shell.goTo("preparations");
	});

	test("creates a preparation with an annotated PDF and a vocabulary term, encrypted end to end", async ({ backend, page, preparation, shell, user }) => {
		const pdf = await makePdf();

		// --- Build the preparation ---
		await preparation.createNew();
		await preparation.title.fill(TITLE);
		await preparation.drop([{ bytes: pdf, path: FILE_NAME }]);
		await preparation.assignLanguage("English", [FILE_NAME]);
		await preparation.openFile(FILE_NAME);

		await preparation.annotate("highlight", "renewable energy");
		await expect.poll(() => preparation.annotatedPixelsOver("renewable energy")).toBeGreaterThan(0);
		await preparation.addNote("Climate summit", NOTE);
		await expect(preparation.note(NOTE)).toBeVisible();
		await preparation.addVocabularyTerm(TERM);

		await preparation.tab("vocabulary").click();
		// The translation into the other workspace language comes from POST /translate (DeepL, mocked)
		await expect(preparation.vocabularyRow(TERM)).toContainText(`${TERM} [fr]`);
		await preparation.tab("folders").click();

		// --- Save ---
		await preparation.saveNew();
		await expect(preparation.saveError).toBeHidden();

		// --- What the server received: encrypted with the user's key, nothing in clear ---
		const key = await backend.keyOf(user.email);
		expect(backend.preparations).toHaveLength(1);
		expect(await decryptField(key, backend.preparations[0].title, AAD.preparationTitle(backend.preparations[0].id))).toBe(TITLE);

		expect(backend.files).toHaveLength(1);
		const [file] = backend.files;
		expect(await decryptField(key, file.name, AAD.fileName(file.id))).toBe(FILE_NAME);
		expect(file.language).toBe("en");
		expect(await decryptPdfBytes(key, backend.s3Objects.get(file.s3Key) as Uint8Array<ArrayBuffer>, file.id)).toEqual(pdf);

		// Annotations of page 1: the highlight, the note (with its text) and the vocabulary reference
		const page1 = (await decodeStoredActions(key, file.actions, file.id))["1"] as { elements: Array<{ element: { tool?: string; }; }>; generatedResources: Array<{ note: string; }>; references: Array<{ type: string; }>; };
		expect(page1.elements.map(({ element }) => element.tool).filter(Boolean)).toEqual(["highlight", "note", "vocabulary"]);
		expect(page1.generatedResources.map(({ note }) => note)).toEqual([NOTE]);
		expect(page1.references.map(({ type }) => type)).toEqual(["note", "vocabulary"]);

		expect(backend.terms).toHaveLength(1);
		const [term] = backend.terms;
		expect(await decryptField(key, term.translations.en, AAD.translation(term.id, "en"))).toBe(TERM);
		expect(await decryptField(key, term.translations.fr, AAD.translation(term.id, "fr"))).toBe(`${TERM} [fr]`);
		const [occurrence] = backend.occurrences;
		expect(occurrence.pdfFileId).toBe(file.id);
		expect(await decryptField(key, occurrence.text, AAD.occurrenceText(term.id, file.id, occurrence.pageIndex))).toBe(TERM);

		expectNothingInClear(backend, { password: user.password, secrets: [TITLE, FILE_NAME, NOTE, TERM, "renewable energy"] });

		// --- Reload: the session is locked, then everything is restored and decrypted ---
		await page.reload();
		await shell.unlock(user.password);

		await expect(preparation.fileNode(FILE_NAME)).toBeVisible();
		await expect(preparation.title).toHaveValue(TITLE);
		await expect(preparation.pdfText).toContainText("renewable energy");
		await expect.poll(() => preparation.annotatedPixelsOver("renewable energy")).toBeGreaterThan(0);
		expect(await preparation.annotatedPixelsOver("adaptation fund")).toBe(0);
		await expect(preparation.note(NOTE)).toBeAttached();

		await preparation.tab("vocabulary").click();
		await expect(preparation.vocabularyRows).toHaveCount(1);
		await expect(preparation.vocabularyRow(TERM)).toContainText(`${TERM} [fr]`);
	});

	test("edits made during the first save are kept after it, and sent by the next save (B25)", async ({ backend, page, preparation, user }) => {
		await preparation.createNew();
		await preparation.title.fill(TITLE);
		await preparation.drop([{ bytes: await makePdf(), path: FILE_NAME }]);
		await preparation.assignLanguage("English", [FILE_NAME]);
		await preparation.openFile(FILE_NAME);

		// The first save stays in flight (actions upload held) while the user keeps editing
		const release = backend.holdNext("POST", /^\/preparations\/[^/]+\/files\/[^/]+\/actions\/chunk$/);
		await preparation.save();
		await expect.poll(() => backend.apiRequests("POST", /\/actions\/chunk$/).length).toBeGreaterThan(0);
		await preparation.title.fill("Renamed during the first save");
		await preparation.annotate("highlight", "renewable energy");
		release();

		await expect(page).toHaveURL(/[?&]pid=/);
		await expect(preparation.saveError).toBeHidden();
		const key = await backend.keyOf(user.email);
		expect(await decryptField(key, backend.preparations[0].title, AAD.preparationTitle(backend.preparations[0].id))).toBe(TITLE);

		// Not reset to what the first save sent
		await expect(preparation.title).toHaveValue("Renamed during the first save");
		await preparation.openFile(FILE_NAME);
		await expect.poll(() => preparation.annotatedPixelsOver("renewable energy")).toBeGreaterThan(0);

		await preparation.enableEditing();
		await preparation.saveAndWait();
		await expect(preparation.saveError).toBeHidden();
		expect(await decryptField(key, backend.preparations[0].title, AAD.preparationTitle(backend.preparations[0].id))).toBe("Renamed during the first save");
		const page1 = (await decodeStoredActions(key, backend.files[0].actions, backend.files[0].id))["1"] as { elements: Array<{ element: { tool?: string; }; }>; };
		expect(page1.elements.map(({ element }) => element.tool)).toContain("highlight");
	});
});
