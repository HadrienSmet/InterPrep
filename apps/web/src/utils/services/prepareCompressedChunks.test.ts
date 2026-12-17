// @vitest-environment node
import { describe, expect, it } from "vitest";

import { base64ToBytes, bytesToBase64, gunzipBytes } from "../compression";

import { chunkBytes, prepareCompressedChunks, UploadChunk } from "./prepareCompressedChunks";

const SERVER_SAFE_LIMIT = 95_000;

const jsonSize = (chunk: UploadChunk): number => (new TextEncoder().encode(JSON.stringify(chunk)).length);

/** Mirrors what the server does: concatenate parts in index order, then gunzip. */
const reassemble = async (chunks: Array<UploadChunk>): Promise<string> => {
    const parts = [...chunks].sort((a, b) => a.index - b.index).map((chunk) => base64ToBytes(chunk.chunkB64));
    const gzipped = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;

    for (const part of parts) {
        gzipped.set(part, offset);
        offset += part.length;
    }

    return (new TextDecoder().decode(await gunzipBytes(gzipped)));
};

/** Random-looking text so that gzip cannot shrink it much and several chunks are needed. */
const makeIncompressibleText = (length: number): string => {
    const randomBytes = new Uint8Array(length);

    for (let offset = 0; offset < length; offset += 65_536) {
        crypto.getRandomValues(randomBytes.subarray(offset, offset + 65_536));
    }

    return (bytesToBase64(randomBytes).slice(0, length));
};

describe("chunkBytes", () => {
    it("splits bytes into consecutive parts of at most the given size", () => {
        const chunks = chunkBytes(new Uint8Array([1, 2, 3, 4, 5]), 2);

        expect(chunks.map((chunk) => [...chunk])).toEqual([[1, 2], [3, 4], [5]]);
    });

    it("returns no chunk for empty input", () => {
        expect(chunkBytes(new Uint8Array(), 10)).toEqual([]);
    });

    it("throws when the maximum size is not positive", () => {
        expect(() => chunkBytes(new Uint8Array([1]), 0)).toThrow("maxChunkBytes must be > 0");
    });
});

describe("prepareCompressedChunks", () => {
    it("returns a single gzip chunk for a small payload", async () => {
        const chunks = await prepareCompressedChunks("{\"0\":{\"elements\":[]}}");

        expect(chunks).toHaveLength(1);
        expect(chunks[0]).toMatchObject({ encoding: "gzip", index: 0, total: 1 });
        expect(await reassemble(chunks)).toBe("{\"0\":{\"elements\":[]}}");
    });

    it("keeps every request body under 95 kB by default, even for large payloads", async () => {
        const data = makeIncompressibleText(400_000);

        const chunks = await prepareCompressedChunks(data);

        expect(chunks.length).toBeGreaterThan(3);
        for (const chunk of chunks) {
            expect(jsonSize(chunk)).toBeLessThanOrEqual(SERVER_SAFE_LIMIT);
        }
    });

    it("numbers chunks 0..total-1 and shares one uploadId and checksum", async () => {
        const chunks = await prepareCompressedChunks(makeIncompressibleText(250_000));

        expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_, index) => index));
        expect(new Set(chunks.map((chunk) => chunk.total))).toEqual(new Set([chunks.length]));
        expect(new Set(chunks.map((chunk) => chunk.uploadId)).size).toBe(1);
        expect(new Set(chunks.map((chunk) => chunk.checksum)).size).toBe(1);
    });

    it("can be reassembled into the original payload", async () => {
        const data = makeIncompressibleText(250_000);

        const chunks = await prepareCompressedChunks(data);

        expect(await reassemble(chunks)).toBe(data);
    });

    it("sends the base64 SHA-256 of the whole gzipped payload as checksum", async () => {
        const chunks = await prepareCompressedChunks(makeIncompressibleText(150_000));
        const gzipped = Uint8Array.from(chunks.flatMap((chunk) => [...base64ToBytes(chunk.chunkB64)]));

        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", gzipped));

        expect(chunks[0].checksum).toBe(bytesToBase64(digest));
    });

    it("honours a custom request size limit", async () => {
        const chunks = await prepareCompressedChunks(makeIncompressibleText(50_000), { maxChunkRequestBytes: 10_000 });

        expect(chunks.length).toBeGreaterThan(1);
        for (const chunk of chunks) {
            expect(jsonSize(chunk)).toBeLessThanOrEqual(10_000);
        }
    });

    it("refuses a limit too small to even hold the chunk metadata", async () => {
        await expect(prepareCompressedChunks("data", { maxChunkRequestBytes: 100 })).rejects.toThrow(
            /Chunk metadata alone exceeds maxChunkRequestBytes=100/,
        );
    });

    it("uses a new uploadId for each upload", async () => {
        const [first] = await prepareCompressedChunks("same");
        const [second] = await prepareCompressedChunks("same");

        expect(first.uploadId).not.toBe(second.uploadId);
    });
});
