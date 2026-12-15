// @vitest-environment node
import { describe, expect, it } from "vitest";

import { bytesToHex, LEONOR_CIPHERTEXT_HEX, TEST_IV, TEST_PASSWORD, TEST_SALT } from "@/test/crypto";

import { deriveKey, toArrayBuffer } from "./userKey";

const encryptWithFixedIv = async (key: CryptoKey, plaintext: string): Promise<string> => {
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: TEST_IV }, key, new TextEncoder().encode(plaintext));

    return (bytesToHex(new Uint8Array(encrypted)));
};

describe("deriveKey", () => {
    it("derives a non-extractable AES-GCM 256 key restricted to encrypt/decrypt", async () => {
        const key = await deriveKey(TEST_PASSWORD, TEST_SALT);

        expect(key.algorithm).toEqual({ name: "AES-GCM", length: 256 });
        expect(key.extractable).toBe(false);
        expect([...key.usages].sort()).toEqual(["decrypt", "encrypt"]);
    });

    it("uses PBKDF2-SHA-256 with 250 000 iterations (pinned test vector)", async () => {
        const key = await deriveKey(TEST_PASSWORD, TEST_SALT);

        const ciphertextHex = await encryptWithFixedIv(key, "Leonor");

        expect(ciphertextHex).toBe(LEONOR_CIPHERTEXT_HEX);
    });

    it("derives a different key when the salt changes", async () => {
        const otherSalt = TEST_SALT.map((byte) => byte + 1);

        const key = await deriveKey(TEST_PASSWORD, otherSalt);

        expect(await encryptWithFixedIv(key, "Leonor")).not.toBe(LEONOR_CIPHERTEXT_HEX);
    });

    it("derives a different key when the password changes", async () => {
        const key = await deriveKey(`${TEST_PASSWORD}!`, TEST_SALT);

        expect(await encryptWithFixedIv(key, "Leonor")).not.toBe(LEONOR_CIPHERTEXT_HEX);
    });

    it("only uses the bytes of the salt view, not the whole underlying buffer", async () => {
        const padded = new Uint8Array(32);
        padded.set(TEST_SALT, 8);
        const saltView = padded.subarray(8, 24);

        const key = await deriveKey(TEST_PASSWORD, saltView);

        expect(await encryptWithFixedIv(key, "Leonor")).toBe(LEONOR_CIPHERTEXT_HEX);
    });
});

describe("toArrayBuffer", () => {
    it("returns a standalone buffer holding exactly the bytes of the view", () => {
        const source = new Uint8Array([9, 9, 1, 2, 3, 9]);

        const buffer = toArrayBuffer(source.subarray(2, 5));

        expect(buffer.byteLength).toBe(3);
        expect([...new Uint8Array(buffer)]).toEqual([1, 2, 3]);
    });
});
