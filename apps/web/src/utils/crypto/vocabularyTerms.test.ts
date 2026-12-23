// @vitest-environment node
import { describe, expect, it } from "vitest";

import { SavedVocabularyTerm } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptField, isEncryptedField, UnreadableCipherError } from "./field";
import { decryptVocabularyTerms, encryptVocabularyTerms } from "./vocabularyTerms";

const FILE_ID = TEST_OTHER_ROW_ID;
const TERM_B = "5d2a7c1e-8f3b-4a6d-b9e0-2c4f6a8b0d1e";
const boundTerm = (overrides: Partial<SavedVocabularyTerm> = {}) => makeVocabularyTerm({
    id: TEST_ROW_ID,
    occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: FILE_ID, pageIndex: 2 },
    ...overrides,
});
/** encryptVocabularyTerms is typed with the "to post" shape; at runtime saved fields (pdfFileId) are kept. */
const encryptSavedTerms = async (key: CryptoKey, terms: Array<SavedVocabularyTerm>): Promise<Array<SavedVocabularyTerm>> => (
    (await encryptVocabularyTerms(key, terms)) as Array<SavedVocabularyTerm>
);

describe("encryptVocabularyTerms (occurrence text as enc:v2: bound to term / file / page)", () => {
    it("encrypts only the occurrence text and keeps translations, colour and metadata in clear", async () => {
        const key = await importTestKey();
        const term = boundTerm();

        const [encrypted] = await encryptSavedTerms(key, [term]);

        expect(encrypted.occurrence.text).not.toContain("climate change");
        expect(isEncryptedField(encrypted.occurrence.text)).toBe(true);
        expect(await decryptField(key, encrypted.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TEST_ROW_ID, FILE_ID, 2))).toBe("climate change");
        expect(encrypted.translations).toEqual(term.translations);
        expect(encrypted.color).toEqual(term.color);
        expect({ ...encrypted.occurrence, text: undefined }).toEqual({ ...term.occurrence, text: undefined });
    });

    it("does not mutate the input terms", async () => {
        const key = await importTestKey();
        const term = boundTerm();

        await encryptVocabularyTerms(key, [term]);

        expect(term.occurrence.text).toBe("climate change");
    });

    it("uses the clientId of an unsaved term (no id yet)", async () => {
        const key = await importTestKey();
        const { id: _id, ...unsaved } = boundTerm({ clientId: TEST_ROW_ID });

        const [encrypted] = await encryptVocabularyTerms(key, [unsaved]);

        expect(await decryptField(key, encrypted.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TEST_ROW_ID, FILE_ID, 2))).toBe("climate change");
    });

    it("refuses to encrypt a term without a valid id or file id", async () => {
        const key = await importTestKey();

        await expect(encryptVocabularyTerms(key, [makeVocabularyTerm()])).rejects.toThrow();
    });
});

describe("decryptVocabularyTerms", () => {
    it("restores the occurrence text of every term, preserving order", async () => {
        const key = await importTestKey();
        const terms = [
            boundTerm(),
            boundTerm({ id: TERM_B, occurrence: { ...boundTerm().occurrence, text: "carbon tax" } }),
        ];
        const encrypted = await encryptSavedTerms(key, terms);

        expect(await decryptVocabularyTerms(key, encrypted)).toEqual(terms);
    });

    it("also decrypts every entry of occurrences (returned by the GET routes)", async () => {
        const key = await importTestKey();
        const first = boundTerm().occurrence;
        const second = { ...first, pageIndex: 3, text: "climate changes" };
        const [encryptedFirst, encryptedSecond] = (await encryptSavedTerms(key, [
            boundTerm({ occurrence: first }),
            boundTerm({ occurrence: second }),
        ])).map((term) => term.occurrence);
        const saved: SavedVocabularyTerm = { ...boundTerm(), occurrence: encryptedFirst, occurrences: [encryptedFirst, encryptedSecond] };

        const [decrypted] = await decryptVocabularyTerms(key, [saved]);

        expect(decrypted.occurrence).toEqual(first);
        expect(decrypted.occurrences).toEqual([first, second]);
    });

    it("rejects terms encrypted with another key", async () => {
        const encrypted = await encryptSavedTerms(await importTestKey(), [boundTerm()]);

        await expect(decryptVocabularyTerms(await importTestKey(OTHER_RAW_KEY_HEX), encrypted)).rejects.toThrow();
    });

    it("fails when the text is read at another page, file or term", async () => {
        const key = await importTestKey();
        const [encrypted] = await encryptSavedTerms(key, [boundTerm()]);

        await expect(decryptVocabularyTerms(key, [{ ...encrypted, occurrence: { ...encrypted.occurrence, pageIndex: 3 } }])).rejects.toThrow();
        await expect(decryptVocabularyTerms(key, [{ ...encrypted, occurrence: { ...encrypted.occurrence, pdfFileId: TEST_ROW_ID } }])).rejects.toThrow();
        await expect(decryptVocabularyTerms(key, [{ ...encrypted, id: FILE_ID }])).rejects.toThrow();
    });

    it("refuses a legacy {iv, payload} text, an enc:v1: envelope and plaintext as unreadable", async () => {
        const key = await importTestKey();
        const withText = (text: string) => boundTerm({ occurrence: { ...boundTerm().occurrence, text } });

        for (const text of [
            JSON.stringify({ iv: [1, 2, 3], payload: [4, 5, 6] }),
            "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w",
            "climate change",
        ]) {
            await expect(decryptVocabularyTerms(key, [withText(text)])).rejects.toThrow(UnreadableCipherError);
        }
    });
});
