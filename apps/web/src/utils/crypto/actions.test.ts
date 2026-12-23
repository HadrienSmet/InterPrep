// @vitest-environment node
import { describe, expect, it } from "vitest";

import { FileAction } from "@repo/types";

import {
    bytesToHex,
    EMPTY_ACTIONS_CIPHERTEXT_HEX,
    EMPTY_ACTIONS_ENVELOPE_V2,
    importTestKey,
    OTHER_RAW_KEY_HEX,
    TEST_OTHER_ROW_ID,
    TEST_ROW_ID,
    useFixedIv,
} from "@/test/crypto";
import { makeFileAction, makeNote } from "@/test/fixtures";

import { base64ToBytes, bytesToBase64, gunzipBytes, gzipBytes } from "../compression";

import { decryptActions, encryptActions } from "./actions";
import { decoder, encoder } from "./core";
import { UnreadableCipherError } from "./field";

const ACTIONS: Record<number, FileAction> = {
    0: makeFileAction(),
    2: makeFileAction({ generatedResources: [makeNote()] }),
};

describe("encryptActions / decryptActions", () => {
    it("serialises the encrypted actions as a JSON { iv, payload } string (pinned format)", async () => {
        useFixedIv();
        const key = await importTestKey();

        const serialised = await encryptActions(key, { 0: { elements: [] } });
        const parsed = JSON.parse(serialised) as Record<string, Array<number>>;

        expect(Object.keys(parsed).sort()).toEqual(["iv", "payload"]);
        expect(bytesToHex(parsed.payload)).toBe(EMPTY_ACTIONS_CIPHERTEXT_HEX);
    });

    it("round-trips the actions of every page", async () => {
        const key = await importTestKey();

        const serialised = await encryptActions(key, ACTIONS);

        expect(await decryptActions(key, serialised)).toEqual(ACTIONS);
    });

    it("does not leak note contents in clear text", async () => {
        const key = await importTestKey();

        const serialised = await encryptActions(key, ACTIONS);

        expect(serialised).not.toContain("Check the figures");
    });

    it("survives the storage pipeline: gzip → base64 → base64 decode → gunzip", async () => {
        const key = await importTestKey();
        const serialised = await encryptActions(key, ACTIONS);

        const storedBase64 = bytesToBase64(await gzipBytes(encoder.encode(serialised)));
        const restored = decoder.decode(await gunzipBytes(base64ToBytes(storedBase64)));

        expect(await decryptActions(key, restored)).toEqual(ACTIONS);
    });

    it("rejects actions encrypted with another key", async () => {
        const serialised = await encryptActions(await importTestKey(), ACTIONS);

        await expect(decryptActions(await importTestKey(OTHER_RAW_KEY_HEX), serialised)).rejects.toThrow();
    });

    it("rejects a stored value that is not JSON", async () => {
        const key = await importTestKey();

        await expect(decryptActions(key, "corrupted")).rejects.toThrow("Invalid encrypted JSON payload");
    });
});

describe("encryptActions / decryptActions bound to the file (enc:v2:, AAD PdfFile:<id>:actions)", () => {
    it("matches the independent vector", async () => {
        useFixedIv();
        const key = await importTestKey();

        expect(await encryptActions(key, { 0: { elements: [] } }, TEST_ROW_ID)).toBe(EMPTY_ACTIONS_ENVELOPE_V2);
        expect(await decryptActions(key, EMPTY_ACTIONS_ENVELOPE_V2, TEST_ROW_ID)).toEqual({ 0: { elements: [] } });
    });

    it("round-trips through the storage pipeline and never leaks note contents", async () => {
        const key = await importTestKey();
        const serialised = await encryptActions(key, ACTIONS, TEST_ROW_ID);

        const storedBase64 = bytesToBase64(await gzipBytes(encoder.encode(serialised)));
        const restored = decoder.decode(await gunzipBytes(base64ToBytes(storedBase64)));

        expect(serialised.startsWith("enc:v2:")).toBe(true);
        expect(serialised).not.toContain("Check the figures");
        expect(await decryptActions(key, restored, TEST_ROW_ID)).toEqual(ACTIONS);
    });

    it("refuses the actions of file A read as file B, and the legacy {iv, payload} format", async () => {
        const key = await importTestKey();
        const fileA = await encryptActions(key, ACTIONS, TEST_ROW_ID);
        const legacy = await encryptActions(key, ACTIONS);

        await expect(decryptActions(key, fileA, TEST_OTHER_ROW_ID)).rejects.toThrow();
        await expect(decryptActions(key, legacy, TEST_ROW_ID)).rejects.toThrow(UnreadableCipherError);
        await expect(decryptActions(await importTestKey(OTHER_RAW_KEY_HEX), fileA, TEST_ROW_ID)).rejects.toThrow();
    });
});
