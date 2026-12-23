import { decodeStoredActions } from "../fixtures/crypto";
import { SEEDED_FILE, seedPreparation } from "../fixtures/seeds";
import { expect, test } from "../fixtures/test";
import { expectNothingInClear } from "../support/encryption";

const TITLE = "Trade council";
const NOTE = "Check the acronym";
const TERM = "neutrality pledge";

test.describe("Editing a saved preparation", () => {
	test.beforeEach(async ({ backend, preparation, shell, signIn, user }) => {
		await seedPreparation(backend, user, { title: TITLE });
		await signIn();
		await shell.goTo("preparations");
		await preparation.open(TITLE);
		await preparation.openFile(SEEDED_FILE);
		await preparation.enableEditing();
	});

	test("adds annotations to a saved file, then removes them: both saves are persisted", async ({ backend, page, preparation, shell, user }) => {
		const key = await backend.keyOf(user.email);
		const [file] = backend.files;

		// --- Add a highlight and a note, save (patch: actions re-uploaded in encrypted chunks) ---
		await preparation.annotate("highlight", "renewable energy");
		await preparation.addNote("Climate summit", NOTE);
		await preparation.saveAndWait();
		await expect(preparation.saveError).toBeHidden();

		const saved = (await decodeStoredActions(key, file.actions, file.id))["1"] as { elements: Array<unknown>; generatedResources: Array<{ note: string; }>; };
		expect(saved.generatedResources.map(({ note }) => note)).toEqual([NOTE]);
		expect(backend.apiRequests("PATCH", /\/files$/).every((request) => !request.body.includes("actions"))).toBe(true);

		// --- Remove both (undo), save again ---
		await preparation.undo();
		await preparation.undo();
		await expect(preparation.note(NOTE)).toHaveCount(0);
		await expect.poll(() => preparation.annotatedPixelsOver("renewable energy")).toBe(0);
		await preparation.saveAndWait();
		await expect(preparation.saveError).toBeHidden();

		const afterRemoval = await decodeStoredActions(key, file.actions, file.id) as Record<string, { elements?: Array<unknown>; generatedResources?: Array<unknown>; }>;
		expect(afterRemoval["1"]?.elements ?? []).toEqual([]);
		expect(afterRemoval["1"]?.generatedResources ?? []).toEqual([]);
		expectNothingInClear(backend, { password: user.password, secrets: [TITLE, SEEDED_FILE, NOTE] });

		// --- Reload: the removals are persisted ---
		await page.reload();
		await shell.unlock(user.password);
		await preparation.openFile(SEEDED_FILE);
		await expect(preparation.pdfText).toContainText("renewable energy");
		expect(await preparation.annotatedPixelsOver("renewable energy")).toBe(0);
		await expect(page.locator(".document-note")).toHaveCount(0);
	});

	test("removing a vocabulary term after saving it detaches it from the preparation", async ({ backend, page, preparation, shell, user }) => {
		await preparation.addVocabularyTerm(TERM);
		await preparation.saveAndWait();
		expect(backend.terms).toHaveLength(1);

		await preparation.undo();
		await preparation.tab("vocabulary").click();
		await expect(preparation.vocabularyRow(TERM)).toHaveCount(0, { timeout: 5_000 });
		await preparation.tab("folders").click();
		await preparation.saveAndWait();

		expect(backend.apiRequests("DELETE", /\/vocabulary\//)).toHaveLength(1);
		await page.reload();
		await shell.unlock(user.password);
		await preparation.tab("vocabulary").click();
		await expect(preparation.vocabularyRows).toHaveCount(0);
	});
});
