// @vitest-environment node
import { describe, expect, it } from "vitest";

import { bytesToHex, importTestKey, LEONOR_PDF_V2_HEX, OTHER_RAW_KEY_HEX, TEST_ROW_ID, useFixedIv } from "@/test/crypto";

import { decryptBinary, encryptBinary } from "./binary";

const toBuffer = (text: string): ArrayBuffer => (new TextEncoder().encode(text).buffer);
const aad = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const PDF_AAD = `leonor/enc/v2:PdfFile:${TEST_ROW_ID}:pdf`;

describe("encryptBinary / decryptBinary", () => {
    it("round-trips arbitrary bytes", async () => {
        const key = await importTestKey();
        const bytes = Uint8Array.from({ length: 1024 }, (_, index) => index % 256);

        const encrypted = await encryptBinary(key, bytes.buffer, aad(PDF_AAD));
        const decrypted = await decryptBinary(key, encrypted, aad(PDF_AAD));

        expect(new Uint8Array(decrypted)).toEqual(bytes);
    });

    it("matches the independent vector (Node aes-256-gcm with setAAD)", async () => {
        useFixedIv();
        const key = await importTestKey();

        const { iv, payload } = await encryptBinary(key, toBuffer("Leonor"), aad(PDF_AAD));

        expect(bytesToHex(iv) + bytesToHex(payload)).toBe(LEONOR_PDF_V2_HEX);
    });

    it("rejects decryption with another key", async () => {
        const key = await importTestKey();
        const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
        const encrypted = await encryptBinary(key, toBuffer("pdf bytes"), aad(PDF_AAD));

        await expect(decryptBinary(otherKey, encrypted, aad(PDF_AAD))).rejects.toThrow();
    });

    it("rejects a truncated ciphertext (missing GCM tag bytes)", async () => {
        const key = await importTestKey();
        const encrypted = await encryptBinary(key, toBuffer("pdf bytes"), aad(PDF_AAD));

        await expect(decryptBinary(key, { ...encrypted, payload: encrypted.payload.slice(0, -1) }, aad(PDF_AAD))).rejects.toThrow();
    });

    it("fails with another AAD", async () => {
        const key = await importTestKey();
        const encrypted = await encryptBinary(key, toBuffer("pdf bytes"), aad("context A"));

        expect(new TextDecoder().decode(await decryptBinary(key, encrypted, aad("context A")))).toBe("pdf bytes");
        await expect(decryptBinary(key, encrypted, aad("context B"))).rejects.toThrow();
        await expect(decryptBinary(key, encrypted, aad(""))).rejects.toThrow();
    });
});
