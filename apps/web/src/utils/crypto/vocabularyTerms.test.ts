// @vitest-environment node
import { describe, expect, it } from "vitest";

import { SavedVocabularyTerm } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptField, isEncryptedFieldV2 } from "./field";
import { decryptVocabularyTerms, encryptVocabularyTerms } from "./vocabularyTerms";

/** encryptVocabularyTerms is typed with the "to post" shape; at runtime saved fields (pdfFileId) are kept. */
const encryptSavedTerms = async (key: CryptoKey, terms: Array<SavedVocabularyTerm>): Promise<Array<SavedVocabularyTerm>> => (
    (await encryptVocabularyTerms(key, terms)) as Array<SavedVocabularyTerm>
);

describe("encryptVocabularyTerms", () => {
    it("encrypts only the occurrence text and keeps translations, colour and metadata in clear", async () => {
        const key = await importTestKey();
        const term = makeVocabularyTerm();

        const [encrypted] = await encryptVocabularyTerms(key, [term]);

        expect(encrypted.occurrence.text).not.toContain("climate change");
        expect(Object.keys(JSON.parse(encrypted.occurrence.text) as object).sort()).toEqual(["iv", "payload"]);
        expect(encrypted.translations).toEqual(term.translations);
        expect(encrypted.color).toEqual(term.color);
        expect({ ...encrypted.occurrence, text: undefined }).toEqual({ ...term.occurrence, text: undefined });
    });

    it("does not mutate the input terms", async () => {
        const key = await importTestKey();
        const term = makeVocabularyTerm();

        await encryptVocabularyTerms(key, [term]);

        expect(term.occurrence.text).toBe("climate change");
    });
});

describe("decryptVocabularyTerms", () => {
    it("restores the occurrence text of every term, preserving order", async () => {
        const key = await importTestKey();
        const terms = [
            makeVocabularyTerm({ id: "a" }),
            makeVocabularyTerm({ id: "b", occurrence: { ...makeVocabularyTerm().occurrence, text: "carbon tax" } }),
        ];
        const encrypted = await encryptSavedTerms(key, terms);

        const decrypted = await decryptVocabularyTerms(key, encrypted);

        expect(decrypted).toEqual(terms);
    });

    it("also decrypts every entry of occurrences (returned by the GET routes)", async () => {
        const key = await importTestKey();
        const first = makeVocabularyTerm().occurrence;
        const second = { ...first, pageIndex: 3, text: "climate changes" };
        const [encryptedFirst, encryptedSecond] = (await encryptSavedTerms(key, [
            makeVocabularyTerm({ occurrence: first }),
            makeVocabularyTerm({ occurrence: second }),
        ])).map((term) => term.occurrence);
        const saved: SavedVocabularyTerm = { ...makeVocabularyTerm(), occurrence: encryptedFirst, occurrences: [encryptedFirst, encryptedSecond] };

        const [decrypted] = await decryptVocabularyTerms(key, [saved]);

        expect(decrypted.occurrence).toEqual(first);
        expect(decrypted.occurrences).toEqual([first, second]);
    });

    it("rejects terms encrypted with another key", async () => {
        const encrypted = await encryptSavedTerms(await importTestKey(), [makeVocabularyTerm()]);

        await expect(decryptVocabularyTerms(await importTestKey(OTHER_RAW_KEY_HEX), encrypted)).rejects.toThrow();
    });
});

describe("bound mode (occurrence text as enc:v2: bound to term / file / page)", () => {
    const BOUND = { bound: true } as const;
    const FILE_ID = TEST_OTHER_ROW_ID;
    const boundTerm = (overrides: Partial<SavedVocabularyTerm> = {}) => makeVocabularyTerm({
        id: TEST_ROW_ID,
        occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: FILE_ID, pageIndex: 2 },
        ...overrides,
    });

    it("encrypts the text as a v2 envelope of (termId, pdfFileId, pageIndex) and round-trips", async () => {
        const key = await importTestKey();
        const term = boundTerm();

        const [encrypted] = (await encryptVocabularyTerms(key, [term], BOUND)) as Array<SavedVocabularyTerm>;

        expect(isEncryptedFieldV2(encrypted.occurrence.text)).toBe(true);
        expect(await decryptField(key, encrypted.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TEST_ROW_ID, FILE_ID, 2))).toBe("climate change");
        expect(await decryptVocabularyTerms(key, [encrypted], BOUND)).toEqual([term]);
    });

    it("uses the clientId of an unsaved term (no id yet)", async () => {
        const key = await importTestKey();
        const { id: _id, ...unsaved } = boundTerm({ clientId: TEST_ROW_ID });

        const [encrypted] = await encryptVocabularyTerms(key, [unsaved], BOUND);

        expect(await decryptField(key, encrypted.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TEST_ROW_ID, FILE_ID, 2))).toBe("climate change");
    });

    it("fails when the text is read at another page, file or term, or is not a v2 envelope", async () => {
        const key = await importTestKey();
        const [encrypted] = (await encryptVocabularyTerms(key, [boundTerm()], BOUND)) as Array<SavedVocabularyTerm>;
        const [legacy] = (await encryptVocabularyTerms(key, [boundTerm()])) as Array<SavedVocabularyTerm>;

        await expect(decryptVocabularyTerms(key, [{ ...encrypted, occurrence: { ...encrypted.occurrence, pageIndex: 3 } }], BOUND)).rejects.toThrow();
        await expect(decryptVocabularyTerms(key, [{ ...encrypted, occurrence: { ...encrypted.occurrence, pdfFileId: TEST_ROW_ID } }], BOUND)).rejects.toThrow();
        await expect(decryptVocabularyTerms(key, [{ ...encrypted, id: FILE_ID }], BOUND)).rejects.toThrow();
        await expect(decryptVocabularyTerms(key, [legacy], BOUND)).rejects.toThrow();
    });

    it("refuses to encrypt a term without a valid id or file id", async () => {
        const key = await importTestKey();

        await expect(encryptVocabularyTerms(key, [makeVocabularyTerm()], BOUND)).rejects.toThrow();
    });
});
