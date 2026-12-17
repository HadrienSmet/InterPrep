// @vitest-environment node
import { describe, expect, it } from "vitest";

import { bytesToHex, importTestKey, LEONOR_CIPHERTEXT_HEX, OTHER_RAW_KEY_HEX, TEST_IV, useFixedIv } from "@/test/crypto";

import { decryptString, encryptString } from "./string";

describe("encryptString / decryptString", () => {
    it("round-trips unicode text", async () => {
        const key = await importTestKey();
        const text = "Zusammenarbeit — coopération 合作 🤝";

        const encrypted = await encryptString(key, text);

        expect(await decryptString(key, encrypted)).toBe(text);
    });

    it("produces the pinned { iv, payload } layout: 12-byte IV as numbers, ciphertext followed by the GCM tag", async () => {
        useFixedIv();
        const key = await importTestKey();

        const encrypted = await encryptString(key, "Leonor");

        expect(encrypted.iv).toEqual(Array.from(TEST_IV));
        expect(bytesToHex(encrypted.payload)).toBe(LEONOR_CIPHERTEXT_HEX);
        expect(encrypted.payload).toHaveLength("Leonor".length + 16);
    });

    it("stays JSON-serialisable (plain number arrays), as stored in VocabularyOccurrence.text", async () => {
        const key = await importTestKey();

        const encrypted = await encryptString(key, "term");
        const restored = JSON.parse(JSON.stringify(encrypted)) as typeof encrypted;

        expect(await decryptString(key, restored)).toBe("term");
    });

    it("uses a fresh random IV for each encryption", async () => {
        const key = await importTestKey();

        const first = await encryptString(key, "same text");
        const second = await encryptString(key, "same text");

        expect(first.iv).not.toEqual(second.iv);
        expect(first.payload).not.toEqual(second.payload);
    });

    it("rejects decryption with another key", async () => {
        const key = await importTestKey();
        const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
        const encrypted = await encryptString(key, "secret");

        await expect(decryptString(otherKey, encrypted)).rejects.toThrow();
    });

    it("rejects a tampered ciphertext (GCM authentication)", async () => {
        const key = await importTestKey();
        const encrypted = await encryptString(key, "secret");
        const tamperedPayload = [...encrypted.payload];
        tamperedPayload[0] ^= 0xff;

        await expect(decryptString(key, { ...encrypted, payload: tamperedPayload })).rejects.toThrow();
    });

    it("rejects a modified IV", async () => {
        const key = await importTestKey();
        const encrypted = await encryptString(key, "secret");
        const tamperedIv = [...encrypted.iv];
        tamperedIv[11] ^= 0x01;

        await expect(decryptString(key, { ...encrypted, iv: tamperedIv })).rejects.toThrow();
    });
});
