// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { SavedVocabularyTerm } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptField, encryptField, isEncryptedField } from "./field";
import { decryptVocabularyTermsFromApi, decryptVocabularyTermsFromApiSafely, encryptVocabularyTermsForApi } from "./vocabularyFields";

const PLACEHOLDER = "Unreadable item";
const TERM_A = TEST_ROW_ID;
const TERM_B = "5d2a7c1e-8f3b-4a6d-b9e0-2c4f6a8b0d1e";
const FILE_ID = TEST_OTHER_ROW_ID;
const V1_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
const boundTerm = (overrides: Partial<SavedVocabularyTerm> = {}): SavedVocabularyTerm => makeVocabularyTerm({
	id: TERM_A,
	occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: FILE_ID, pageIndex: 4 },
	translations: { en: "climate change", fr: "changement climatique", de: "" },
	...overrides,
});

describe("encryptVocabularyTermsForApi", () => {
	it("binds every value to its location; keeps keys, colour and metadata in clear", async () => {
		const key = await importTestKey();
		const term = boundTerm();

		const [encrypted] = await encryptVocabularyTermsForApi(key, [term]);

		expect(JSON.stringify(encrypted)).not.toContain("climat");
		expect(JSON.stringify(encrypted)).not.toContain("speech.pdf");
		expect(isEncryptedField(encrypted.occurrence.text)).toBe(true);
		expect(isEncryptedField(encrypted.occurrence.filePath)).toBe(true);
		expect(isEncryptedField(encrypted.translations.fr)).toBe(true);
		expect(Object.keys(encrypted.translations)).toEqual(["en", "fr", "de"]);
		expect(encrypted.translations.de).toBe("");
		expect(await decryptField(key, encrypted.translations.fr, CIPHER_CONTEXTS.translation(TERM_A, "fr"))).toBe("changement climatique");
		expect(await decryptField(key, encrypted.occurrence.filePath, CIPHER_CONTEXTS.occurrenceFilePath(TERM_A, FILE_ID, 4))).toBe("/Root/speech.pdf");
		expect(await decryptField(key, encrypted.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TERM_A, FILE_ID, 4))).toBe("climate change");
		expect(encrypted.color).toEqual(term.color);
		expect(encrypted.id).toBe(TERM_A);
		expect(encrypted.occurrence.pdfFileId).toBe(FILE_ID);
		expect(encrypted.occurrence.language).toBe("en");
		expect(encrypted.occurrence.pageIndex).toBe(4);
	});

	it("does not mutate the input", async () => {
		const key = await importTestKey();
		const term = boundTerm();

		await encryptVocabularyTermsForApi(key, [term]);

		expect(term).toEqual(boundTerm());
	});

	it("uses the clientId of an unsaved term, which becomes its id once saved", async () => {
		const key = await importTestKey();
		const { id: _id, ...unsaved } = boundTerm({ clientId: TERM_A });

		const [encrypted] = await encryptVocabularyTermsForApi(key, [unsaved]);

		expect(await decryptVocabularyTermsFromApi(key, [{ ...encrypted, id: TERM_A }])).toEqual([boundTerm({ clientId: TERM_A })]);
	});
});

describe("decryptVocabularyTermsFromApi", () => {
	it("round-trips terms and every occurrence (strict and tolerant readers)", async () => {
		const key = await importTestKey();
		const term = boundTerm();
		const [encrypted] = await encryptVocabularyTermsForApi(key, [term]);
		const saved: SavedVocabularyTerm = { ...encrypted, occurrences: [encrypted.occurrence, encrypted.occurrence] };

		expect(await decryptVocabularyTermsFromApi(key, [saved])).toEqual([{ ...term, occurrences: [term.occurrence, term.occurrence] }]);
		expect(await decryptVocabularyTermsFromApiSafely(key, [saved], PLACEHOLDER)).toEqual([{ ...term, occurrences: [term.occurrence, term.occurrence] }]);
	});

	it("refuses plaintext translations / file paths and enc:v1: envelopes", async () => {
		const key = await importTestKey();
		const [encrypted] = await encryptVocabularyTermsForApi(key, [boundTerm()]);

		await expect(decryptVocabularyTermsFromApi(key, [{ ...encrypted, translations: { ...encrypted.translations, fr: "plain" } }])).rejects.toThrow();
		await expect(decryptVocabularyTermsFromApi(key, [{ ...encrypted, translations: { ...encrypted.translations, fr: V1_FIELD_ENVELOPE } }])).rejects.toThrow();
		await expect(decryptVocabularyTermsFromApi(key, [{ ...encrypted, occurrence: { ...encrypted.occurrence, filePath: "/Root/speech.pdf" } }])).rejects.toThrow();
	});

	it("rejects terms encrypted with another key", async () => {
		const encrypted = await encryptVocabularyTermsForApi(await importTestKey(), [boundTerm()]);

		await expect(decryptVocabularyTermsFromApi(await importTestKey(OTHER_RAW_KEY_HEX), encrypted)).rejects.toThrow();
	});
});

describe("per-item tolerant decryption (A11)", () => {
	it("replaces only the unreadable values of one term and keeps every other term", async () => {
		const key = await importTestKey();
		const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [readable] = await encryptVocabularyTermsForApi(key, [boundTerm()]);
		const [foreign] = await encryptVocabularyTermsForApi(otherKey, [boundTerm({ id: TERM_B })]);
		const broken = { ...foreign, translations: { ...foreign.translations, en: await encryptField(key, "readable translation", CIPHER_CONTEXTS.translation(TERM_B, "en")) } };

		const decrypted = await decryptVocabularyTermsFromApiSafely(key, [readable, broken], PLACEHOLDER);

		expect(decrypted[0]).toEqual(boundTerm());
		expect(decrypted[1].occurrence.text).toBe(PLACEHOLDER);
		expect(decrypted[1].occurrence.filePath).toBe(PLACEHOLDER);
		expect(decrypted[1].translations).toEqual({ en: "readable translation", fr: PLACEHOLDER, de: "" });
		expect(decrypted[1].id).toBe(TERM_B);
	});

	it("gives an empty occurrence to a term returned without any (its files were deleted)", async () => {
		const key = await importTestKey();
		const [encrypted] = await encryptVocabularyTermsForApi(key, [boundTerm()]);
		const withoutOccurrence = { ...encrypted, occurrence: undefined, occurrences: [] } as unknown as SavedVocabularyTerm;

		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [withoutOccurrence], PLACEHOLDER);

		expect(decrypted.occurrence).toEqual({ filePath: "", language: "", pageIndex: 0, pdfFileId: "", text: "" });
		expect(decrypted.translations).toEqual(boundTerm().translations);
	});

	it("shows the placeholder for texts swapped between two occurrences, a translation moved to another locale and legacy values", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [termA, termB] = await encryptVocabularyTermsForApi(key, [boundTerm(), boundTerm({ id: TERM_B })]);
		const swappedA = { ...termA, occurrence: { ...termA.occurrence, text: termB.occurrence.text }, translations: { ...termA.translations, en: termA.translations.fr, fr: termA.translations.en } };
		const otherPage = { ...termB, occurrence: { ...termB.occurrence, pageIndex: 5 } };
		const legacy: SavedVocabularyTerm = {
			...boundTerm(),
			occurrence: { ...boundTerm().occurrence, filePath: V1_FIELD_ENVELOPE, text: JSON.stringify({ iv: [1], payload: [2] }) },
			translations: { en: "climate change", fr: V1_FIELD_ENVELOPE, de: "" },
		};

		const [decryptedA, decryptedB, decryptedLegacy] = await decryptVocabularyTermsFromApiSafely(key, [swappedA, otherPage, legacy], PLACEHOLDER);

		expect(decryptedA.occurrence).toEqual({ ...boundTerm().occurrence, text: PLACEHOLDER });
		expect(decryptedA.translations).toEqual({ en: PLACEHOLDER, fr: PLACEHOLDER, de: "" });
		expect(decryptedB.occurrence.text).toBe(PLACEHOLDER);
		expect(decryptedB.occurrence.filePath).toBe(PLACEHOLDER);
		expect(decryptedB.translations).toEqual(boundTerm().translations);
		expect(decryptedLegacy.occurrence.text).toBe(PLACEHOLDER);
		expect(decryptedLegacy.occurrence.filePath).toBe(PLACEHOLDER);
		expect(decryptedLegacy.translations).toEqual({ en: PLACEHOLDER, fr: PLACEHOLDER, de: "" });
		await expect(decryptVocabularyTermsFromApi(key, [swappedA])).rejects.toThrow();
	});

	it("shows the placeholder (instead of failing the list) for a term whose id is not a UUID", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [encrypted] = await encryptVocabularyTermsForApi(key, [boundTerm()]);

		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [{ ...encrypted, id: "ckv9x2h3k0000" }], PLACEHOLDER);

		expect(decrypted.occurrence.text).toBe(PLACEHOLDER);
		expect(decrypted.translations.fr).toBe(PLACEHOLDER);
	});
});

describe("unreadable values are never overwritten by the placeholder (S8)", () => {
	it("sends the raw values of unreadable fields back unchanged (v2 or not) and encrypts new values", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [termA, termB] = await encryptVocabularyTermsForApi(key, [boundTerm(), boundTerm({ id: TERM_B })]);
		const fromApi: SavedVocabularyTerm = {
			...termA,
			occurrence: { ...termA.occurrence, text: termB.occurrence.text, filePath: "plain injected path" },
			translations: { ...termA.translations, fr: termB.translations.fr },
		};
		const [decrypted] = await decryptVocabularyTermsFromApiSafely(key, [fromApi], PLACEHOLDER);

		const edited: SavedVocabularyTerm = { ...decrypted, translations: { ...decrypted.translations, en: "global warming" } };
		const [sent] = await encryptVocabularyTermsForApi(key, [edited]);

		expect(sent.occurrence.text).toBe(termB.occurrence.text);
		expect(sent.translations.fr).toBe(termB.translations.fr);
		// Never re-encrypted as if typed by the user: the server refuses it instead (D14)
		expect(sent.occurrence.filePath).toBe("plain injected path");
		expect(await decryptField(key, sent.translations.en, CIPHER_CONTEXTS.translation(TERM_A, "en"))).toBe("global warming");

		const [retyped] = await encryptVocabularyTermsForApi(key, [{ ...decrypted, translations: { ...decrypted.translations, fr: "réchauffement" } }]);

		expect(await decryptField(key, retyped.translations.fr, CIPHER_CONTEXTS.translation(TERM_A, "fr"))).toBe("réchauffement");
	});

	it("never restores anything for a new term (no id) even if it shows the placeholder text", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const [foreign] = await encryptVocabularyTermsForApi(await importTestKey(OTHER_RAW_KEY_HEX), [boundTerm()]);
		await decryptVocabularyTermsFromApiSafely(key, [foreign], PLACEHOLDER);
		const { id: _id, ...unsaved } = boundTerm({ clientId: TERM_A, translations: { fr: PLACEHOLDER } });

		const [sent] = await encryptVocabularyTermsForApi(key, [unsaved]);

		expect(await decryptField(key, sent.translations.fr, CIPHER_CONTEXTS.translation(TERM_A, "fr"))).toBe(PLACEHOLDER);
	});
});
