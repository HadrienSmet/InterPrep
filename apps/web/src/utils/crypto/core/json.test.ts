// @vitest-environment node
import { describe, expect, it } from "vitest";

import { bytesToHex, EMPTY_ACTIONS_CIPHERTEXT_HEX, importTestKey, OTHER_RAW_KEY_HEX, TEST_IV, useFixedIv } from "@/test/crypto";

import { decryptJson, encryptJson } from "./json";
import { encryptString } from "./string";

describe("encryptJson / decryptJson", () => {
    it("round-trips structured data", async () => {
        const key = await importTestKey();
        const data = { 0: { elements: [{ type: "rect", width: 12.5 }] }, 3: { elements: [] } };

        const encrypted = await encryptJson(key, data);

        expect(await decryptJson(key, encrypted)).toEqual(data);
    });

    it("encrypts JSON.stringify(data) with AES-GCM (pinned test vector)", async () => {
        useFixedIv();
        const key = await importTestKey();

        const encrypted = await encryptJson(key, { 0: { elements: [] } });

        expect(encrypted.iv).toEqual(Array.from(TEST_IV));
        expect(bytesToHex(encrypted.payload)).toBe(EMPTY_ACTIONS_CIPHERTEXT_HEX);
    });

    it("is interchangeable with encryptString of the serialised value", async () => {
        const key = await importTestKey();

        const encrypted = await encryptString(key, JSON.stringify(["a", 1]));

        expect(await decryptJson(key, encrypted)).toEqual(["a", 1]);
    });

    it("rejects decryption with another key", async () => {
        const key = await importTestKey();
        const otherKey = await importTestKey(OTHER_RAW_KEY_HEX);
        const encrypted = await encryptJson(key, { secret: true });

        await expect(decryptJson(otherKey, encrypted)).rejects.toThrow();
    });

    it("throws a dedicated error when the decrypted text is not JSON", async () => {
        const key = await importTestKey();
        const encrypted = await encryptString(key, "not json {");

        await expect(decryptJson(key, encrypted)).rejects.toThrow("Invalid encrypted JSON payload");
    });
});
