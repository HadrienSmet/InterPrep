// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { SavedVocabularyTerm } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptField, decryptFieldOrPlaceholder, encryptField, isEncryptedField, isEncryptedFieldV2 } from "./field";
import { decryptVocabularyTermsFromApi, decryptVocabularyTermsFromApiSafely, encryptVocabularyTermsForApi } from "./vocabularyFields";
import { encryptVocabularyTerms } from "./vocabularyTerms";

describe("encryptVocabularyTermsForApi", () => {
	it("encrypts occurrence text, file path and every translation; keeps keys, colour and metadata in clear", async () => {
		const key = await importTestKey();
		const term = makeVocabularyTerm({ translations: { en: "climate change", fr: "changement climatique", de: "" } });

		const [encrypted] = await encryptVocabularyTermsForApi(key, [term]);
		const serialised = JSON.stringify(encrypted);

		expect(serialised).not.toContain("climate");
		expect(serialised).not.toContain("speech.pdf");
		expect(Object.keys(JSON.parse(encrypted.occurrence.text) as object).sort()).toEqual(["iv", "payload"]);
		expect(isEncryptedField(encrypted.occurrence.filePath)).toBe(true);
		expect(Object.keys(encrypted.translations)).toEqual(["en", "fr", "de"]);
		expect(isEncryptedField(encrypted.translations.fr)).toBe(true);
		expect(encrypted.translations.de).toBe("");
		expect(encrypted.color).toEqual(term.color);
		expect(encrypted.id).toBe(term.id);
		expect(encrypted.occurrence.pdfFileId).toBe("file-1");
		expect(encrypted.occurrence.language).toBe("en");
		expect(encrypted.occurrence.pageIndex).toBe(0);
	});

	it("does not mutate the input", async () => {
		const key = await importTestKey();
		const term = makeVocabularyTerm();

		await encryptVocabularyTermsForApi(key, [term]);

		expect(term).toEqual(makeVocabularyTerm());
	});
});

describe("decryptVocabularyTermsFromApi", () => {
	it("round-trips terms and every occurrence", async () => {
		const key = await importTestKey();
		const term = makeVocabularyTerm();
		const [encrypted] = await encryptVocabularyTermsForApi(key, [term]);
		const saved: SavedVocabularyTerm = { ...encrypted, occurrences: [encrypted.occurrence, encrypted.occurrence] };

		const [decrypted] = await decryptVocabularyTermsFromApi(key, [saved]);

		expect(decrypted).toEqual({ ...term, occurrences: [term.occurrence, term.occurrence] });
	});

	it("reads legacy terms whose translations and file path are still in clear (only the text was encrypted)", async () => {
		const key = await importTestKey();
		const term = makeVocabularyTerm();
		const legacy = (await encryptVocabularyTerms(key, [term])) as Array<SavedVocabularyTerm>;

		expect(await decryptVocabularyTermsFromApi(key, legacy)).toEqual([term]);
	});

	it("reads mixed maps (one translation edited by an older client in clear)", async () => {
		const key = await importTestKey();
		const [encrypted] = await encryptVocabularyTermsForApi(key, [makeVocabularyTerm({ translations: { en: "a", fr: "b" } })]);

		const [decrypted] = await decryptVocabularyTermsFromApi(key, [{ ...encrypted, translations: { ...encrypted.translations, fr: "plain" } }]);

		expect(decrypted.translations).toEqual({ en: "a", fr: "plain" });
	});

	it("rejects terms encrypted with another key", async () => {
		const encrypted = await encryptVocabularyTermsForApi(await importTestKey(), [makeVocabularyTerm()]);

		await expect(decryptVocabularyTermsFromApi(await importTestKey(OTHER_RAW_KEY_HEX), encrypted)).rejects.toThrow();
	});
});

describe("per-item tolerant decryption (A11)", () => {
	const PLACEHOLDER = "Unreadable item";

	it("decryptFieldOrPlaceholder returns the value, legacy plaintext as-is, and the placeholder (logged) for an undecryptable envelope", async () => {
		const key = await importTestKey();
		const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

		const readable = await encryptField(key, "OMS");
		const unreadable = await encryptField(otherKey, "OMS");

		expect(await decryptFieldOrPlaceholder(key, readable, PLACEHOLDER)).toEqual({ raw: readable, unreadable: false, value: "OMS" });
		expect(await decryptFieldOrPlaceholder(key, "legacy", PLACEHOLDER)).toEqual({ raw: "legacy", unreadable: false, value: "legacy" });
		expect(errorSpy).not.toHaveBeenCalled();
		expect(await decryptFieldOrPlaceholder(key, unreadable, PLACEHOLDER)).toEqual({ raw: unreadable, unreadable: true, value: PLACEHOLDER });
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});

	it("decrypts readable terms like the strict version", async () => {
		const key = await importTestKey();
		const term = makeVocabularyTerm({ occurrences: [makeVocabularyTerm().occurrence] });
		const encrypted = await encryptVocabularyTermsForApi(key, [term]);
		const withEncryptedOccurrences = [{ ...encrypted[0], occurrences: [encrypted[0].occurrence] }];

		expect(await decryptVocabularyTermsFromApiSafely(key, withEncryptedOccurrences, PLACEHOLDER))
			.toEqual(await decryptVocabularyTermsFromApi(key, withEncryptedOccurrences));
	});

	it("replaces only the unreadable values of one term and keeps every other term", async () => {
		const key = await importTestKey();
		const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [readable] = await encryptVocabularyTermsForApi(key, [makeVocabularyTerm({ id: "term-1" })]);
		const [foreign] = await encryptVocabularyTermsForApi(otherKey, [makeVocabularyTerm({ id: "term-2" })]);
		const broken = { ...foreign, translations: { ...foreign.translations, en: await encryptField(key, "readable translation") } };

		const decrypted = await decryptVocabularyTermsFromApiSafely(key, [readable, broken], PLACEHOLDER);

		expect(decrypted[0]).toEqual(makeVocabularyTerm({ id: "term-1" }));
		expect(decrypted[1].occurrence.text).toBe(PLACEHOLDER);
		expect(decrypted[1].occurrence.filePath).toBe(PLACEHOLDER);
		expect(decrypted[1].translations).toEqual({ fr: PLACEHOLDER, en: "readable translation" });
		expect(decrypted[1].id).toBe("term-2");
	});

	it("gives an empty occurrence to a term returned without any (its files were deleted)", async () => {
		const key = await importTestKey();
		const [encrypted] = await encryptVocabularyTermsForApi(key, [makeVocabularyTerm()]);
		const withoutOccurrence = { ...encrypted, occurrence: undefined, occurrences: [] } as unknown as SavedVocabularyTerm;

		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [withoutOccurrence], PLACEHOLDER);

		expect(decrypted.occurrence).toEqual({ filePath: "", language: "", pageIndex: 0, pdfFileId: "", text: "" });
		expect(decrypted.translations).toEqual({ fr: "changement climatique" });
	});
});

describe("unreadable values are never overwritten by the placeholder (S8)", () => {
	const PLACEHOLDER = "Unreadable item";

	const loadBrokenTerm = async () => {
		const key = await importTestKey();
		const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [foreign] = await encryptVocabularyTermsForApi(otherKey, [makeVocabularyTerm({ id: "term-2" })]);
		const fromApi: SavedVocabularyTerm = { ...foreign, translations: { ...foreign.translations, en: await encryptField(key, "readable") } };
		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [fromApi], PLACEHOLDER);

		return ({ decrypted, fromApi, key });
	};

	it("sends the original ciphertexts back when the term is saved with the placeholders unchanged", async () => {
		const { decrypted, fromApi, key } = await loadBrokenTerm();
		const edited: SavedVocabularyTerm = { ...decrypted, translations: { ...decrypted.translations, en: "changed" } };

		const [sent] = await encryptVocabularyTermsForApi(key, [edited]);

		expect(sent.translations.fr).toBe(fromApi.translations.fr);
		expect(sent.occurrence.filePath).toBe(fromApi.occurrence.filePath);
		expect(sent.occurrence.text).toBe(fromApi.occurrence.text);
		expect(sent.translations.en).not.toBe(fromApi.translations.en);
		expect(await decryptField(key, sent.translations.en)).toBe("changed");
	});

	it("encrypts a new value typed by the user over an unreadable one", async () => {
		const { decrypted, fromApi, key } = await loadBrokenTerm();

		const [sent] = await encryptVocabularyTermsForApi(key, [{ ...decrypted, translations: { ...decrypted.translations, fr: "nouvelle traduction" } }]);

		expect(sent.translations.fr).not.toBe(fromApi.translations.fr);
		expect(await decryptField(key, sent.translations.fr)).toBe("nouvelle traduction");
	});

	it("never restores anything for a new term (no id) even if it shows the placeholder text", async () => {
		const { key } = await loadBrokenTerm();

		const [sent] = await encryptVocabularyTermsForApi(key, [{ ...makeVocabularyTerm({ translations: { fr: PLACEHOLDER } }), id: undefined }]);

		expect(await decryptField(key, sent.translations.fr)).toBe(PLACEHOLDER);
	});
});

describe("bound mode (translations and occurrences bound to their term / file / page)", () => {
	const BOUND = { bound: true } as const;
	const PLACEHOLDER = "Unreadable item";
	const TERM_A = TEST_ROW_ID;
	const TERM_B = "5d2a7c1e-8f3b-4a6d-b9e0-2c4f6a8b0d1e";
	const FILE_ID = TEST_OTHER_ROW_ID;
	const boundTerm = (overrides: Partial<SavedVocabularyTerm> = {}): SavedVocabularyTerm => makeVocabularyTerm({
		id: TERM_A,
		occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: FILE_ID, pageIndex: 4 },
		translations: { en: "climate change", fr: "changement climatique", de: "" },
		...overrides,
	});

	it("binds every value to its location and round-trips (strict and tolerant readers)", async () => {
		const key = await importTestKey();
		const term = boundTerm();

		const [encrypted] = await encryptVocabularyTermsForApi(key, [term], BOUND);
		const saved: SavedVocabularyTerm = { ...encrypted, occurrences: [encrypted.occurrence] };

		expect(JSON.stringify(encrypted)).not.toContain("climat");
		expect(isEncryptedFieldV2(encrypted.occurrence.text)).toBe(true);
		expect(isEncryptedFieldV2(encrypted.occurrence.filePath)).toBe(true);
		expect(isEncryptedFieldV2(encrypted.translations.fr)).toBe(true);
		expect(encrypted.translations.de).toBe("");
		expect(await decryptField(key, encrypted.translations.fr, CIPHER_CONTEXTS.translation(TERM_A, "fr"))).toBe("changement climatique");
		expect(await decryptField(key, encrypted.occurrence.filePath, CIPHER_CONTEXTS.occurrenceFilePath(TERM_A, FILE_ID, 4))).toBe("/Root/speech.pdf");
		expect(await decryptField(key, encrypted.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TERM_A, FILE_ID, 4))).toBe("climate change");
		expect(await decryptVocabularyTermsFromApi(key, [saved], BOUND)).toEqual([{ ...term, occurrences: [term.occurrence] }]);
		expect(await decryptVocabularyTermsFromApiSafely(key, [saved], PLACEHOLDER, BOUND)).toEqual([{ ...term, occurrences: [term.occurrence] }]);
	});

	it("uses the clientId of an unsaved term, which becomes its id once saved", async () => {
		const key = await importTestKey();
		const { id: _id, ...unsaved } = boundTerm({ clientId: TERM_A });

		const [encrypted] = await encryptVocabularyTermsForApi(key, [unsaved], BOUND);

		expect(await decryptVocabularyTermsFromApi(key, [{ ...encrypted, id: TERM_A }], BOUND)).toEqual([boundTerm({ clientId: TERM_A })]);
	});

	it("shows the placeholder for texts swapped between two occurrences, a translation moved to another locale and legacy values", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [termA, termB] = await encryptVocabularyTermsForApi(key, [boundTerm(), boundTerm({ id: TERM_B })], BOUND);
		const [legacy] = await encryptVocabularyTermsForApi(key, [boundTerm()]);
		const swappedA = { ...termA, occurrence: { ...termA.occurrence, text: termB.occurrence.text }, translations: { ...termA.translations, en: termA.translations.fr, fr: termA.translations.en } };
		const otherPage = { ...termB, occurrence: { ...termB.occurrence, pageIndex: 5 } };

		const [decryptedA, decryptedB, decryptedLegacy] = await decryptVocabularyTermsFromApiSafely(key, [swappedA, otherPage, legacy], PLACEHOLDER, BOUND);

		expect(decryptedA.occurrence).toEqual({ ...boundTerm().occurrence, text: PLACEHOLDER });
		expect(decryptedA.translations).toEqual({ en: PLACEHOLDER, fr: PLACEHOLDER, de: "" });
		expect(decryptedB.occurrence.text).toBe(PLACEHOLDER);
		expect(decryptedB.occurrence.filePath).toBe(PLACEHOLDER);
		expect(decryptedB.translations).toEqual(boundTerm().translations);
		expect(decryptedLegacy.occurrence.text).toBe(PLACEHOLDER);
		expect(decryptedLegacy.occurrence.filePath).toBe(PLACEHOLDER);
		expect(decryptedLegacy.translations).toEqual({ en: PLACEHOLDER, fr: PLACEHOLDER, de: "" });
		await expect(decryptVocabularyTermsFromApi(key, [swappedA], BOUND)).rejects.toThrow();
	});

	it("shows the placeholder (instead of failing the list) for a term whose id is not a UUID", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [encrypted] = await encryptVocabularyTermsForApi(key, [boundTerm()], BOUND);

		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [{ ...encrypted, id: "ckv9x2h3k0000" }], PLACEHOLDER, BOUND);

		expect(decrypted.occurrence.text).toBe(PLACEHOLDER);
		expect(decrypted.translations.fr).toBe(PLACEHOLDER);
	});

	it("S8: sends the raw values of unreadable fields back unchanged (v2 or not) and encrypts new values", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [termA, termB] = await encryptVocabularyTermsForApi(key, [boundTerm(), boundTerm({ id: TERM_B })], BOUND);
		const fromApi: SavedVocabularyTerm = {
			...termA,
			occurrence: { ...termA.occurrence, text: termB.occurrence.text, filePath: "plain injected path" },
			translations: { ...termA.translations, fr: termB.translations.fr },
		};
		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [fromApi], PLACEHOLDER, BOUND);

		const edited: SavedVocabularyTerm = { ...decrypted, translations: { ...decrypted.translations, en: "global warming" } };
		const [sent] = await encryptVocabularyTermsForApi(key, [edited], BOUND);

		expect(sent.occurrence.text).toBe(termB.occurrence.text);
		expect(sent.translations.fr).toBe(termB.translations.fr);
		// Never re-encrypted as if typed by the user: the server refuses it instead (D14)
		expect(sent.occurrence.filePath).toBe("plain injected path");
		expect(await decryptField(key, sent.translations.en, CIPHER_CONTEXTS.translation(TERM_A, "en"))).toBe("global warming");

		const [retyped] = await encryptVocabularyTermsForApi(key, [{ ...decrypted, translations: { ...decrypted.translations, fr: "réchauffement" } }], BOUND);

		expect(await decryptField(key, retyped.translations.fr, CIPHER_CONTEXTS.translation(TERM_A, "fr"))).toBe("réchauffement");
	});
});
