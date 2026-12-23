import { decodeStoredActions, toBase64Url } from "../fixtures/crypto";
import type { FakeBackend } from "../fixtures/fakeBackend";
import { makePdf } from "../fixtures/pdf";
import { SEEDED_FILE, seededTerm, seedPreparation } from "../fixtures/seeds";
import { expect, test, type TestUser } from "../fixtures/test";
import { expectNothingInClear } from "../support/encryption";
import { EN } from "../support/i18n";

/**
 * Plan ciphertext-binding §8.2: every value is bound to its row / column / locale (AAD). A value moved by the server to
 * another location, a value in a legacy format or in clear is never shown (placeholder or PDF error), and saving
 * afterwards never overwrites nor "launders" it into a genuine envelope (S8, anti-laundering rule).
 */

const PLACEHOLDER = EN.commons.unreadableItem;
const PDF_ERROR = EN.files.editor.errors.display;
const SECURITY_COUNCIL = "Security council briefing";
const GENERAL_ASSEMBLY = "General assembly debate";

/** A pre-binding (`enc:v1:`) envelope of `value`: AES-GCM with the user's own key, but without associated data */
const legacyV1Envelope = async (key: CryptoKey, value: string) => {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
	const payload = new Uint8Array(await globalThis.crypto.subtle.encrypt({ iv, name: "AES-GCM" }, key, new TextEncoder().encode(value)));
	const packed = new Uint8Array(iv.length + payload.length);
	packed.set(iv, 0);
	packed.set(payload, iv.length);

	return (`enc:v1:${toBase64Url(packed)}`);
};
/** Two seeded preparations without files */
const seedTwoPreparations = async (backend: FakeBackend, user: TestUser) => {
	const first = await backend.seedPreparation(user.email, user.workspace.id, { title: SECURITY_COUNCIL });
	const second = await backend.seedPreparation(user.email, user.workspace.id, { title: GENERAL_ASSEMBLY });

	return ([first, second] as const);
};
/** Titles sent by PATCH for `preparationId` (S8: an unreadable title may only be sent back as received) */
const patchedTitles = (backend: FakeBackend, preparationId: string) => (
	backend.apiRequests("PATCH", new RegExp(`/preparations/${preparationId}$`)).map((request) => JSON.parse(request.body).title as string)
);

test.describe("Ciphertext binding", () => {
	test("titles swapped between two preparations show the placeholder, never the other preparation's title", async ({ backend, page, preparation, shell, signIn, user }) => {
		const [first, second] = await seedTwoPreparations(backend, user);
		[first.title, second.title] = [second.title, first.title];

		await signIn();
		await shell.goTo("preparations");

		await expect(preparation.listItem(PLACEHOLDER)).toHaveCount(2);
		await expect(page.getByText(SECURITY_COUNCIL)).toHaveCount(0);
		await expect(page.getByText(GENERAL_ASSEMBLY)).toHaveCount(0);
	});

	test("a v1 envelope or a plaintext title injected by the server shows the placeholder, never the text", async ({ backend, page, preparation, shell, signIn, user }) => {
		const injectedV1 = "Injected through a v1 envelope";
		const injectedPlaintext = "Injected in clear by the server";
		const [first, second] = await seedTwoPreparations(backend, user);
		// The v1 envelope is made with the user's real key: only the missing binding makes it unreadable
		first.title = await legacyV1Envelope(await backend.keyOf(user.email), injectedV1);
		second.title = injectedPlaintext;

		await signIn();
		await shell.goTo("preparations");

		await expect(preparation.listItem(PLACEHOLDER)).toHaveCount(2);
		await expect(page.getByText(injectedV1)).toHaveCount(0);
		await expect(page.getByText(injectedPlaintext)).toHaveCount(0);

		// Opened, the title field shows the placeholder too
		await page.locator(".preparations-list .accordion-item__header").first().click();
		await page.locator(".preparation-content").filter({ visible: true }).first().click();
		await expect(preparation.title).toHaveValue(PLACEHOLDER);
	});

	test("PDF contents swapped between two files show the PDF error, never the other file", async ({ backend, page, preparation, shell, signIn, user }) => {
		const title = "Swapped documents";
		await backend.seedPreparation(user.email, user.workspace.id, {
			files: [
				{ filePath: "", language: "en", name: "first.pdf", pdf: await makePdf() },
				{ filePath: "", language: "en", name: "second.pdf", pdf: await makePdf([["Second document", "closing remarks"]]) },
			],
			title,
		});
		const [first, second] = backend.files;
		[first.s3Key, second.s3Key] = [second.s3Key, first.s3Key];

		await signIn();
		await shell.goTo("preparations");
		await preparation.open(title);
		const pdfError = page.getByRole("alert").filter({ hasText: PDF_ERROR });

		// The names are still readable (only the contents were moved)
		await preparation.fileNode("first.pdf").click();
		await expect(pdfError).toBeVisible({ timeout: 20_000 });
		await expect(preparation.pdfText).toHaveCount(0);

		await preparation.fileNode("second.pdf").click();
		await expect.poll(() => backend.requests.filter(({ method, target }) => target === "s3" && method === "GET").length).toBe(2);
		await expect(pdfError).toBeVisible({ timeout: 20_000 });
		await expect(preparation.pdfText).toHaveCount(0);
	});

	test("translations swapped between two locales show the placeholder in the dictionary", async ({ backend, dictionary, page, shell, signIn, user }) => {
		await seedPreparation(backend, user, { terms: [seededTerm("renewable energy", "énergie renouvelable")], title: "Energy forum" });
		const [term] = backend.terms;
		[term.translations.en, term.translations.fr] = [term.translations.fr, term.translations.en];

		await signIn();
		await shell.goTo("dictionary");

		await expect(dictionary.rows).toHaveCount(1);
		// The French cell holds the English envelope: unreadable there. The English column shows the occurrence text,
		// which is still bound to its own location (VocabularyOccurrence), so it stays readable
		await expect(dictionary.rows.first().getByRole("cell").filter({ hasText: PLACEHOLDER })).toHaveCount(1);
		await expect(dictionary.rows.first().locator("em")).toHaveText("renewable energy");
		await expect(page.getByText("énergie renouvelable")).toHaveCount(0);
	});

	for (const tampering of ["swapped with another preparation", "replaced by plaintext"] as const) {
		test(`saving a preparation whose title was ${tampering} keeps the raw title and overwrites nothing else`, async ({ backend, page, preparation, shell, signIn, user }) => {
			const { preparation: tampered, url } = await seedPreparation(backend, user, { title: SECURITY_COUNCIL });
			const other = await backend.seedPreparation(user.email, user.workspace.id, { title: GENERAL_ASSEMBLY });
			if (tampering === "swapped with another preparation") {
				[tampered.title, other.title] = [other.title, tampered.title];
			} else {
				tampered.title = "Injected in clear by the server";
			}
			const rawTitles = { other: other.title, tampered: tampered.title };
			const [file] = backend.files;
			const fileBefore = { ...file };
			const pdfBefore = backend.s3Objects.get(file.s3Key);

			await signIn();
			await page.goto(url);
			await shell.unlock(user.password);
			await expect(preparation.title).toHaveValue(PLACEHOLDER);

			// An ordinary edit of the readable file, then a save
			await preparation.openFile(SEEDED_FILE);
			await preparation.enableEditing();
			await preparation.annotate("highlight", "renewable energy");
			await preparation.saveAndWait();
			await expect(preparation.saveError).toBeHidden();

			// The annotations are saved, bound to the file
			const actions = await decodeStoredActions(await backend.keyOf(user.email), file.actions, file.id) as Record<string, { elements: Array<{ element: { tool?: string; }; }>; }>;
			expect(actions["1"].elements.map(({ element }) => element.tool)).toEqual(["highlight"]);
			// The unreadable title is never re-encrypted (laundered) nor replaced by the placeholder: at most sent back as received
			expect(patchedTitles(backend, tampered.id).every((title) => title === rawTitles.tampered)).toBe(true);
			expect(tampered.title).toBe(rawTitles.tampered);
			expect(other.title).toBe(rawTitles.other);
			expect(patchedTitles(backend, other.id)).toEqual([]);
			// Nothing else of the file was rewritten
			expect({ filePath: file.filePath, language: file.language, name: file.name, s3Key: file.s3Key }).toEqual({
				filePath: fileBefore.filePath,
				language: fileBefore.language,
				name: fileBefore.name,
				s3Key: fileBefore.s3Key,
			});
			expect(backend.s3Objects.get(file.s3Key)).toEqual(pdfBefore);
			expectNothingInClear(backend, { password: user.password, secrets: [SECURITY_COUNCIL, GENERAL_ASSEMBLY, SEEDED_FILE, PLACEHOLDER] });
		});
	}
});
