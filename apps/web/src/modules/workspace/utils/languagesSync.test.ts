import { describe, expect, it, vi } from "vitest";

import { importTestKey, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";
import { CIPHER_CONTEXTS, decryptField, encryptField, isEncryptedField } from "@/utils";

import { fillTranslationsForAddedLanguages, getAddedLanguages, LanguagesSyncServices } from "./languagesSync";

/** Former unbound envelope ("Leonor" without AAD): only used as an unreadable input */
const LEONOR_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";

const ok = <T,>(data: T) => ({ success: true as const, data });

const makeServices = (terms: Parameters<typeof ok>[0]) => ({
	getTerms: vi.fn(async () => ok(terms)),
	patchTranslations: vi.fn(async () => ok({ updated: 1, skipped: 0 })),
	translate: vi.fn(async ({ targets, text }: { readonly targets: Array<string>; readonly text: string; }) => (
		ok(Object.fromEntries(targets.map(lang => [lang, `${text} (${lang})`])))
	)),
}) as unknown as LanguagesSyncServices & {
	readonly patchTranslations: ReturnType<typeof vi.fn>;
	readonly translate: ReturnType<typeof vi.fn>;
};

describe("getAddedLanguages", () => {
	it("lists the working and native languages that were not in the workspace", () => {
		expect(getAddedLanguages({ languages: ["en", "fr"], nativeLanguage: "fr" }, { languages: ["en", "de"], nativeLanguage: "it" }))
			.toEqual(["de", "it"]);
	});

	it("keeps the current value of the fields that are not updated", () => {
		expect(getAddedLanguages({ languages: ["en"], nativeLanguage: "fr" }, { name: "Renamed" } as never)).toEqual([]);
		expect(getAddedLanguages({ languages: ["en"], nativeLanguage: "fr" }, { nativeLanguage: "de" })).toEqual(["de"]);
	});
});

describe("fillTranslationsForAddedLanguages", () => {
	const TERM_ID = TEST_ROW_ID;
	const encryptTranslation = (userKey: CryptoKey, value: string, locale: string, termId: string = TERM_ID) => (
		encryptField(userKey, value, CIPHER_CONTEXTS.translation(termId, locale))
	);
	type SentTerms = [{ terms: Array<{ id: string; translations: Record<string, string> }>; workspaceId: string }];

	it("translates from the source decrypted with its own context and sends new values bound to (term, locale)", async () => {
		const userKey = await importTestKey();
		const term = makeVocabularyTerm({
			id: TERM_ID,
			translations: {
				en: await encryptTranslation(userKey, "climate change", "en"),
				fr: await encryptTranslation(userKey, "changement climatique", "fr"),
				de: "",
			},
		});
		const services = makeServices([term]);

		const sent = await fillTranslationsForAddedLanguages({ addedLanguages: ["de", "it"], services, userKey, workspaceId: "ws-1" });

		expect(sent).toBe(1);
		// Source = language of the oldest occurrence ("en"), only the missing languages are requested
		expect(services.translate).toHaveBeenCalledWith({ origin: "en", targets: ["de", "it"], text: "climate change" });
		const [{ terms, workspaceId }] = services.patchTranslations.mock.calls[0] as SentTerms;
		expect(workspaceId).toBe("ws-1");
		expect(terms).toHaveLength(1);
		expect(terms[0].id).toBe(TERM_ID);
		expect(Object.keys(terms[0].translations).sort()).toEqual(["de", "it"]);
		expect(Object.values(terms[0].translations).every(isEncryptedField)).toBe(true);
		expect(await decryptField(userKey, terms[0].translations.de, CIPHER_CONTEXTS.translation(TERM_ID, "de"))).toBe("climate change (de)");
		// Bound: unreadable under another locale or another term
		await expect(decryptField(userKey, terms[0].translations.de, CIPHER_CONTEXTS.translation(TERM_ID, "it"))).rejects.toThrow();
		await expect(decryptField(userKey, terms[0].translations.de, CIPHER_CONTEXTS.translation(TEST_OTHER_ROW_ID, "de"))).rejects.toThrow();
	});

	it("skips terms already translated, without source text, or whose source is not a v2 envelope of its location", async () => {
		const userKey = await importTestKey();
		const OTHER_TERM_IDS = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
		const services = makeServices([
			makeVocabularyTerm({ id: TERM_ID, translations: { en: await encryptTranslation(userKey, "x", "en"), de: await encryptTranslation(userKey, "y", "de") } }),
			makeVocabularyTerm({ id: OTHER_TERM_IDS[0], translations: { en: "", fr: "" } }),
			makeVocabularyTerm({ id: OTHER_TERM_IDS[1], translations: { en: "Plaintext source" } }),
			makeVocabularyTerm({ id: OTHER_TERM_IDS[2], translations: { en: LEONOR_FIELD_ENVELOPE } }),
			// Moved from another term / locale
			makeVocabularyTerm({ id: TEST_OTHER_ROW_ID, translations: { en: await encryptTranslation(userKey, "moved", "en", TERM_ID) } }),
			makeVocabularyTerm({ id: TERM_ID, translations: { en: await encryptTranslation(userKey, "moved", "fr") } }),
			// Not a UUID: the context can't be built
			makeVocabularyTerm({ id: "term-1", translations: { en: await encryptTranslation(userKey, "x", "en") } }),
		]);
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

		const sent = await fillTranslationsForAddedLanguages({ addedLanguages: ["de"], services, userKey, workspaceId: "ws-1" });

		expect(sent).toBe(0);
		expect(services.translate).not.toHaveBeenCalled();
		expect(services.patchTranslations).not.toHaveBeenCalled();
		// Skipped sources are logged without their value
		expect(JSON.stringify(consoleError.mock.calls.map(call => call.map(String)))).not.toContain("Plaintext source");
	});

	it("falls back to any filled translation", async () => {
		const userKey = await importTestKey();
		const term = makeVocabularyTerm({ id: TERM_ID, translations: { en: "", fr: await encryptTranslation(userKey, "changement climatique", "fr") } });
		const services = makeServices([term]);

		await fillTranslationsForAddedLanguages({ addedLanguages: ["de"], services, userKey, workspaceId: "ws-1" });

		expect(services.translate).toHaveBeenCalledWith({ origin: "fr", targets: ["de"], text: "changement climatique" });
	});

	it("does nothing when no language was added", async () => {
		const services = makeServices([]);

		await expect(fillTranslationsForAddedLanguages({ addedLanguages: [], services, userKey: await importTestKey(), workspaceId: "ws-1" })).resolves.toBe(0);
		expect(services.getTerms).not.toHaveBeenCalled();
	});
});
