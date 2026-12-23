// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { importTestKey, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeFileAction } from "@/test/fixtures";
import {
    base64ToBytes,
    CIPHER_CONTEXTS,
    decoder,
    decryptActions,
    decryptField,
    decryptPdfFile,
    encryptActions,
    encryptPdfFile,
    gunzipBytes,
    isEncryptedFieldV2,
} from "@/utils";

import { FILES } from "@/modules/files";

import { uploadActionChunks, uploadFile } from "./upload";

vi.mock("@/modules/files", () => ({
    FILES: { deleteS3: vi.fn(), postActionChunk: vi.fn(), postPdf: vi.fn(), upload: vi.fn() },
}));

const ok = <T>(data: T) => ({ success: true as const, data });
const ko = (message: string) => ({ success: false as const, message });
const UPLOAD_PARAMS = {
    actions: "{\"iv\":\"x\",\"payload\":\"y\"}",
    contentType: "application/pdf",
    file: new File(["%PDF"], "speech.pdf", { type: "application/pdf" }),
    filePath: "/Root",
    /** The id the file got when dropped (`crypto.randomUUID()`) */
    id: TEST_ROW_ID,
    name: "speech.pdf",
    preparationId: "prep-1",
};

describe("uploadActionChunks", () => {
    beforeEach(() => {
        vi.mocked(FILES.postActionChunk).mockReset();
    });

    it("resolves once the server reports the upload as completed", async () => {
        vi.mocked(FILES.postActionChunk).mockResolvedValue(ok({ completed: true as const }));

        await uploadActionChunks({ actions: "{}", fileId: "file-1", preparationId: "prep-1" });

        expect(FILES.postActionChunk).toHaveBeenCalledWith(expect.objectContaining({ fileId: "file-1", preparationId: "prep-1" }));
    });

    it("uploads gzip(UTF-8 of one enc:v2 envelope) bound to the file, as the server checks it", async () => {
        const userKey = await importTestKey();
        const actions = { 0: makeFileAction(), 2: makeFileAction() };
        vi.mocked(FILES.postActionChunk).mockResolvedValue(ok({ completed: true as const }));

        await uploadActionChunks({ actions: await encryptActions(userKey, actions, TEST_ROW_ID), fileId: TEST_ROW_ID, preparationId: "prep-1" });

        const chunks = vi.mocked(FILES.postActionChunk).mock.calls.map(([{ body }]) => body).sort((a, b) => a.index - b.index);
        const gz = new Uint8Array(chunks.flatMap(chunk => [...base64ToBytes(chunk.chunkB64)]));
        const envelope = decoder.decode(await gunzipBytes(gz));
        expect(isEncryptedFieldV2(envelope)).toBe(true);
        expect(await decryptActions(userKey, envelope, TEST_ROW_ID)).toEqual(actions);
        await expect(decryptActions(userKey, envelope, TEST_OTHER_ROW_ID)).rejects.toThrow();
    });

    it("retries once with a fresh uploadId after a failed chunk", async () => {
        vi.mocked(FILES.postActionChunk)
            .mockResolvedValueOnce(ko("Checksum mismatch"))
            .mockResolvedValueOnce(ok({ completed: true as const }));

        await uploadActionChunks({ actions: "{}", fileId: "file-1", preparationId: "prep-1" });

        const [first, second] = vi.mocked(FILES.postActionChunk).mock.calls;
        expect(second[0].body.uploadId).not.toBe(first[0].body.uploadId);
    });

    it("throws after the retries when the upload never completes", async () => {
        vi.mocked(FILES.postActionChunk).mockResolvedValue(ok({ received: 1, total: 2 }));

        await expect(uploadActionChunks({ actions: "{}", fileId: "file-1", preparationId: "prep-1" }))
            .rejects.toThrow("Did not succeed to upload all the actions chunks");
        expect(FILES.postActionChunk).toHaveBeenCalledTimes(2);
    });

    it("also retries when a request rejects (network error)", async () => {
        vi.mocked(FILES.postActionChunk)
            .mockRejectedValueOnce(new TypeError("Failed to fetch"))
            .mockResolvedValueOnce(ok({ completed: true as const }));

        await expect(uploadActionChunks({ actions: "{}", fileId: "file-1", preparationId: "prep-1" })).resolves.toBeUndefined();
    });
});

describe("uploadFile", () => {
    let userKey: CryptoKey;
    let params: Parameters<typeof uploadFile>[0];

    beforeEach(async () => {
        userKey = await importTestKey();
        params = { ...UPLOAD_PARAMS, userKey };
        vi.mocked(FILES.upload).mockReset().mockResolvedValue(ok({ headers: { "Content-Type": "application/pdf" }, key: "pdf/key", s3Uri: "s3://k", url: "https://s3" }));
        vi.mocked(FILES.postPdf).mockReset().mockResolvedValue(ok({ id: TEST_ROW_ID }));
        vi.mocked(FILES.postActionChunk).mockReset().mockResolvedValue(ok({ completed: true as const }));
        vi.mocked(FILES.deleteS3).mockReset().mockResolvedValue(ok({ deleted: true }));
    });

    it("uploads to S3, creates the PdfFile, then its actions and returns the server file", async () => {
        const onFileCreated = vi.fn();

        const result = await uploadFile({ ...params, onFileCreated });

        expect(result).toEqual({ id: TEST_ROW_ID });
        expect(FILES.postPdf).toHaveBeenCalledWith({
            filePath: expect.any(String),
            id: TEST_ROW_ID,
            language: undefined,
            name: expect.any(String),
            preparationId: "prep-1",
            s3Key: "pdf/key",
        });
        expect(onFileCreated).toHaveBeenCalledWith(TEST_ROW_ID);
        expect(FILES.postActionChunk).toHaveBeenCalledWith(expect.objectContaining({ fileId: TEST_ROW_ID }));
    });

    it("sends the file name and path bound to the drop id, and never the real name to the presign route", async () => {
        await uploadFile({ ...params, language: "en" });

        const [{ filePath, id, language, name }] = vi.mocked(FILES.postPdf).mock.calls[0];
        expect(id).toBe(TEST_ROW_ID);
        expect(isEncryptedFieldV2(name)).toBe(true);
        expect(isEncryptedFieldV2(filePath)).toBe(true);
        expect(await decryptField(userKey, name, CIPHER_CONTEXTS.fileName(TEST_ROW_ID))).toBe("speech.pdf");
        expect(await decryptField(userKey, filePath, CIPHER_CONTEXTS.filePath(TEST_ROW_ID))).toBe("/Root");
        await expect(decryptField(userKey, name, CIPHER_CONTEXTS.fileName(TEST_OTHER_ROW_ID))).rejects.toThrow();
        await expect(decryptField(userKey, name, CIPHER_CONTEXTS.filePath(TEST_ROW_ID))).rejects.toThrow();
        await expect(decryptField(userKey, filePath, CIPHER_CONTEXTS.filePath(TEST_OTHER_ROW_ID))).rejects.toThrow();
        expect(language).toBe("en");
        expect(vi.mocked(FILES.upload).mock.calls[0][0].fileName).toBe("document.pdf");
    });

    it("PDF bytes encrypted for the drop id decrypt only with that id", async () => {
        const encrypted = await encryptPdfFile(UPLOAD_PARAMS.file, userKey, TEST_ROW_ID);
        await uploadFile({ ...params, file: encrypted });

        const [{ file }] = vi.mocked(FILES.upload).mock.calls[0];
        expect(await (await decryptPdfFile(file, userKey, TEST_ROW_ID)).text()).toBe("%PDF");
        await expect(decryptPdfFile(file, userKey, TEST_OTHER_ROW_ID)).rejects.toThrow();
    });

    it("fails (after recording the row for cleanup) when the server did not keep the client file id", async () => {
        vi.mocked(FILES.postPdf).mockResolvedValue(ok({ id: TEST_OTHER_ROW_ID }));
        const onFileCreated = vi.fn();

        await expect(uploadFile({ ...params, onFileCreated })).rejects.toThrow("did not keep the client file id");
        expect(onFileCreated).toHaveBeenCalledWith(TEST_OTHER_ROW_ID);
        expect(FILES.postActionChunk).not.toHaveBeenCalled();
    });

    it("keeps an empty path (file at the root) empty", async () => {
        await uploadFile({ ...params, filePath: "" });

        expect(vi.mocked(FILES.postPdf).mock.calls[0][0].filePath).toBe("");
    });

    it("reports the created file id before failing on the actions, so a retry can resume", async () => {
        vi.mocked(FILES.postActionChunk).mockResolvedValue(ko("boom"));
        const onFileCreated = vi.fn();

        await expect(uploadFile({ ...params, onFileCreated })).rejects.toThrow("boom");
        expect(onFileCreated).toHaveBeenCalledWith(TEST_ROW_ID);
    });

    it("does not create the PdfFile when the S3 upload fails", async () => {
        vi.mocked(FILES.upload).mockResolvedValue(ko("AccessDenied"));

        await expect(uploadFile(params)).rejects.toThrow("S3 upload failed for \"speech.pdf\": AccessDenied");
        expect(FILES.postPdf).not.toHaveBeenCalled();
    });

    it("deletes the uploaded object when the PdfFile row cannot be created (B25)", async () => {
        vi.mocked(FILES.postPdf).mockResolvedValue(ko("Internal server error"));
        const onFileCreated = vi.fn();

        await expect(uploadFile({ ...params, onFileCreated })).rejects.toThrow("postPdf failed for \"speech.pdf\": Internal server error");
        expect(FILES.deleteS3).toHaveBeenCalledWith("pdf/key");
        expect(onFileCreated).not.toHaveBeenCalled();
        expect(FILES.postActionChunk).not.toHaveBeenCalled();
    });

    it("still reports the creation failure when the orphan cleanup fails", async () => {
        vi.mocked(FILES.postPdf).mockResolvedValue(ko("Internal server error"));
        vi.mocked(FILES.deleteS3).mockRejectedValue(new TypeError("Failed to fetch"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        await expect(uploadFile(params)).rejects.toThrow("postPdf failed");
    });

    it("never deletes the object once the PdfFile row exists", async () => {
        vi.mocked(FILES.postActionChunk).mockResolvedValue(ko("boom"));

        await expect(uploadFile(params)).rejects.toThrow("boom");
        expect(FILES.deleteS3).not.toHaveBeenCalled();
    });
});
