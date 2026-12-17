// @vitest-environment node
import { describe, expect, it } from "vitest";

import { base64ToBytes, bytesToBase64, utf8ToBytes } from "./converters";
import { gunzipBytes, gzipBytes } from "./gzip";
import { safeBuffer } from "./utils";

describe("bytesToBase64 / base64ToBytes", () => {
    it("matches the standard base64 encoding", () => {
        expect(bytesToBase64(utf8ToBytes("Leonor ✓"))).toBe("TGVvbm9yIOKckw==");
    });

    it("round-trips every byte value", () => {
        const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);

        expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    });

    it("handles inputs larger than its internal 32 kB batch without stack overflow", () => {
        const bytes = Uint8Array.from({ length: 100_000 }, (_, index) => (index * 7) % 256);

        expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    });

    it("encodes an empty array as an empty string", () => {
        expect(bytesToBase64(new Uint8Array())).toBe("");
    });
});

describe("gzipBytes / gunzipBytes", () => {
    it("produces a gzip stream (magic bytes 1f 8b)", async () => {
        const compressed = await gzipBytes(utf8ToBytes("hello"));

        expect([...compressed.slice(0, 2)]).toEqual([0x1f, 0x8b]);
    });

    it("round-trips data and shrinks repetitive payloads", async () => {
        const input = utf8ToBytes(JSON.stringify(Array.from({ length: 500 }, () => ({ elements: [] }))));

        const compressed = await gzipBytes(input);

        expect(compressed.length).toBeLessThan(input.length);
        expect(await gunzipBytes(compressed)).toEqual(input);
    });

    it("compresses only the bytes of a subarray view", async () => {
        const buffer = utf8ToBytes("xxxhelloxxx");

        const compressed = await gzipBytes(buffer.subarray(3, 8));

        expect(new TextDecoder().decode(await gunzipBytes(compressed))).toBe("hello");
    });

    it("rejects data that is not gzip", async () => {
        await expect(gunzipBytes(utf8ToBytes("not gzip"))).rejects.toThrow();
    });
});

describe("safeBuffer", () => {
    it("returns an ArrayBuffer limited to the view's window", () => {
        const view = new Uint8Array([1, 2, 3, 4, 5]).subarray(1, 4);

        const buffer = safeBuffer(view);

        expect([...new Uint8Array(buffer)]).toEqual([2, 3, 4]);
    });
});
