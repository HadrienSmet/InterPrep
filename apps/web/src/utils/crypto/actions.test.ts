// @vitest-environment node
import { describe, expect, it } from "vitest";

import { FileAction } from "@repo/types";

import {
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
/** Legacy `{ iv, payload }` JSON format (unbound): only used as an unreadable input */
const encryptLegacyActions = async (key: CryptoKey, actions: Record<number, FileAction>): Promise<string> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(actions)));

    return (JSON.stringify({ iv: Array.from(iv), payload: Array.from(new Uint8Array(payload)) }));
};

describe("encryptActions / decryptActions (enc:v2:, AAD PdfFile:<id>:actions)", () => {
    it("matches the independent vector", async () => {
        useFixedIv();
        const key = await importTestKey();

        expect(await encryptActions(key, { 0: { elements: [] } }, TEST_ROW_ID)).toBe(EMPTY_ACTIONS_ENVELOPE_V2);
        expect(await decryptActions(key, EMPTY_ACTIONS_ENVELOPE_V2, TEST_ROW_ID)).toEqual({ 0: { elements: [] } });
    });

    it("round-trips the actions of every page", async () => {
        const key = await importTestKey();

        const serialised = await encryptActions(key, ACTIONS, TEST_ROW_ID);

        expect(await decryptActions(key, serialised, TEST_ROW_ID)).toEqual(ACTIONS);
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

    it("refuses the actions of file A read as file B, or with another key", async () => {
        const key = await importTestKey();
        const fileA = await encryptActions(key, ACTIONS, TEST_ROW_ID);

        await expect(decryptActions(key, fileA, TEST_OTHER_ROW_ID)).rejects.toThrow();
        await expect(decryptActions(await importTestKey(OTHER_RAW_KEY_HEX), fileA, TEST_ROW_ID)).rejects.toThrow();
    });

    it("refuses the legacy {iv, payload} format, an enc:v1: envelope and plaintext as unreadable", async () => {
        const key = await importTestKey();
        const legacy = await encryptLegacyActions(key, ACTIONS);

        await expect(decryptActions(key, legacy, TEST_ROW_ID)).rejects.toThrow(UnreadableCipherError);
        await expect(decryptActions(key, "enc:v1:AQIDBAUGBwgJCgsMo0j9h6Is2-1I_njXMoG9-nX17C-I7vh3Jh0vYNgiA_kOwtMR4Q", TEST_ROW_ID))
            .rejects.toThrow(UnreadableCipherError);
        await expect(decryptActions(key, JSON.stringify(ACTIONS), TEST_ROW_ID)).rejects.toThrow(UnreadableCipherError);
    });
});
