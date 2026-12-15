// @vitest-environment node
import { describe, expect, it } from "vitest";

import { SavedVocabularyTerm } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";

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
