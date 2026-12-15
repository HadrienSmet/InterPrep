// @vitest-environment node
import { describe, expect, it } from "vitest";

import { FileAction } from "@repo/types";

import { bytesToHex, EMPTY_ACTIONS_CIPHERTEXT_HEX, importTestKey, OTHER_RAW_KEY_HEX, useFixedIv } from "@/test/crypto";
import { makeFileAction, makeNote } from "@/test/fixtures";

import { base64ToBytes, bytesToBase64, gunzipBytes, gzipBytes } from "../compression";

import { decryptActions, encryptActions } from "./actions";
import { decoder, encoder } from "./core";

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
