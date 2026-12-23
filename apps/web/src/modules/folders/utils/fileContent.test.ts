// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { importTestKey, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makePdfMetadata } from "@/test/fixtures";
import { encryptPdfFile } from "@/utils";

import { FILES } from "@/modules/files";

import { createFileContentCache, fetchFileContent } from "./fileContent";

vi.mock("@/modules/files", () => ({ FILES: { getOneS3: vi.fn() } }));

/** A saved file: no content in memory, only its S3 key (its id is the client UUID it was created with) */
const savedFile = (name: string, id: string = TEST_ROW_ID) => {
    const { file: _file, ...metadata } = makePdfMetadata(name, { id, s3Key: `pdf/key-${name}` });

    return (metadata);
};
const content = (name: string) => new File([`%PDF ${name}`], name, { type: "application/pdf" });

describe("fetchFileContent", () => {
    beforeEach(() => {
        vi.mocked(FILES.getOneS3).mockReset();
    });

    it("returns the content of a file added in this session without downloading anything", async () => {
        const file = makePdfMetadata("new.pdf");

        await expect(fetchFileContent(file, await importTestKey())).resolves.toBe(file.file);
        expect(FILES.getOneS3).not.toHaveBeenCalled();
    });

    it("downloads the content of a saved file and decrypts it with the user's key, bound to the file id", async () => {
        const key = await importTestKey();
        const encrypted = await encryptPdfFile(content("speech.pdf"), key, TEST_ROW_ID);
        vi.mocked(FILES.getOneS3).mockResolvedValue({ success: true, data: encrypted });

        const result = await fetchFileContent(savedFile("speech.pdf"), key);

        expect(FILES.getOneS3).toHaveBeenCalledWith("pdf/key-speech.pdf", "speech.pdf");
        expect(result.type).toBe("application/pdf");
        expect(await result.text()).toBe("%PDF speech.pdf");
    });

    it("throws the S3 message when the content cannot be downloaded", async () => {
        vi.mocked(FILES.getOneS3).mockResolvedValue({ success: false, message: "AccessDenied" });

        await expect(fetchFileContent(savedFile("speech.pdf"), await importTestKey())).rejects.toThrow("AccessDenied");
    });

    it("fails instead of returning garbage when the content was encrypted with another key", async () => {
        const encrypted = await encryptPdfFile(content("speech.pdf"), await importTestKey(), TEST_ROW_ID);
        vi.mocked(FILES.getOneS3).mockResolvedValue({ success: true, data: encrypted });

        await expect(fetchFileContent(savedFile("speech.pdf"), await importTestKey("11".repeat(32)))).rejects.toThrow();
    });

    it("refuses the PDF bytes of file A served for file B (or unbound bytes)", async () => {
        const key = await importTestKey();
        const bytesOfA = await encryptPdfFile(content("a.pdf"), key, TEST_ROW_ID);
        vi.mocked(FILES.getOneS3).mockResolvedValueOnce({ success: true, data: bytesOfA });

        await expect(fetchFileContent(savedFile("b.pdf", TEST_OTHER_ROW_ID), key)).rejects.toThrow();

        // Unbound bytes (iv ‖ ciphertext without AAD)
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const unbound = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, await content("a.pdf").arrayBuffer()));
        vi.mocked(FILES.getOneS3).mockResolvedValueOnce({ success: true, data: new File([iv, unbound], "a.pdf.enc") });
        await expect(fetchFileContent(savedFile("a.pdf"), key)).rejects.toThrow();
    });

    it("refuses to download a saved file while the session is locked", async () => {
        await expect(fetchFileContent(savedFile("speech.pdf"), null)).rejects.toThrow(/locked/);
        expect(FILES.getOneS3).not.toHaveBeenCalled();
    });

    it("throws for a file with neither content nor S3 key", async () => {
        const { s3Key: _s3Key, ...unknown } = savedFile("speech.pdf");

        await expect(fetchFileContent(unknown, await importTestKey())).rejects.toThrow(/unknown/);
    });
});

describe("createFileContentCache", () => {
    const loader = () => vi.fn(async (file: { name: string; }) => content(file.name));

    it("returns the content of a file added in this session as is, without loading or caching it", async () => {
        const load = loader();
        const file = makePdfMetadata("new.pdf");

        await expect(createFileContentCache(load).get(file)).resolves.toBe(file.file);
        expect(load).not.toHaveBeenCalled();
    });

    it("loads a saved file once: later and concurrent requests share the same content", async () => {
        const load = loader();
        const cache = createFileContentCache(load);
        const file = savedFile("speech.pdf");

        const [first, concurrent] = await Promise.all([cache.get(file), cache.get(file)]);
        const later = await cache.get({ ...file, name: "renamed.pdf" });

        expect(load).toHaveBeenCalledTimes(1);
        expect(concurrent).toBe(first);
        expect(later).toBe(first);
    });

    it("keeps only the most recently requested contents", async () => {
        const load = loader();
        const cache = createFileContentCache(load, 2);
        const [a, b, c] = ["a.pdf", "b.pdf", "c.pdf"].map(name => savedFile(name, crypto.randomUUID()));

        await cache.get(a);
        await cache.get(b);
        await cache.get(a); // a becomes the most recent: b is the oldest
        await cache.get(c); // evicts b
        await cache.get(a);
        expect(load).toHaveBeenCalledTimes(3);

        await cache.get(b);
        expect(load).toHaveBeenCalledTimes(4);
    });

    it("forgets a failed load so the next request retries", async () => {
        const load = vi.fn()
            .mockRejectedValueOnce(new Error("network"))
            .mockResolvedValueOnce(content("speech.pdf"));
        const cache = createFileContentCache(load);
        const file = savedFile("speech.pdf");

        await expect(cache.get(file)).rejects.toThrow("network");
        await expect(cache.get(file)).resolves.toBeInstanceOf(File);
        expect(load).toHaveBeenCalledTimes(2);
    });
});
