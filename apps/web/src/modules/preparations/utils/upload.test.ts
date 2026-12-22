// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FolderStructure } from "@repo/types";

import { importTestKey } from "@/test/crypto";
import { makePdfMetadata, makeVocabularyTerm } from "@/test/fixtures";
import { decryptField, isEncryptedField } from "@/utils";

import { uploadActionChunks, uploadFile } from "@/modules/pdf";
import { VOCABULARY } from "@/modules/vocabulary";

import { createUploadProgress, uploadPreparation } from "./upload";

vi.mock("@/modules/folders", async () => ({
    ...(await import("@/modules/folders/contexts/manager/foldersManager.utils")),
    ...(await import("@/modules/folders/utils/fileContent")),
}));
vi.mock("@/modules/files", () => ({ FILES: {} }));
vi.mock("@/modules/pdf", () => ({
    PDF_TYPE: { type: "application/pdf" },
    uploadActionChunks: vi.fn(),
    uploadFile: vi.fn(),
}));
vi.mock("@/modules/vocabulary", () => ({ VOCABULARY: { postBulk: vi.fn() } }));

const ok = <T>(data: T) => ({ success: true as const, data });
const FOLDERS: Array<FolderStructure> = [{
    Root: {
        "a.pdf": makePdfMetadata("a.pdf", { id: "a.pdf" }),
        "b.pdf": makePdfMetadata("b.pdf", { id: "b.pdf" }),
    },
}];
const TERM_ON_A = makeVocabularyTerm({ occurrence: { ...makeVocabularyTerm().occurrence, filePath: "/Root/a.pdf" } });

describe("uploadPreparation", () => {
    beforeEach(() => {
        vi.mocked(uploadFile).mockReset();
        vi.mocked(uploadActionChunks).mockReset().mockResolvedValue(undefined);
        vi.mocked(VOCABULARY.postBulk).mockReset().mockResolvedValue(ok([]));
    });

    it("uploads every file and posts each file's terms with the server file id", async () => {
        vi.mocked(uploadFile).mockImplementation(async ({ name }) => ({ id: `server-${name}` }));

        await uploadPreparation({
            folders: FOLDERS,
            foldersActions: {},
            preparationId: "prep-1",
            userKey: await importTestKey(),
            vocabularyTerms: [TERM_ON_A],
            workspaceId: "ws-1",
        });

        expect(uploadFile).toHaveBeenCalledTimes(2);
        const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
        expect(terms[0].occurrence.pdfFileId).toBe("server-a.pdf");
        expect(terms[0].id).toBeUndefined();
    });

    it("passes the key to uploadFile and posts terms with every user-content field encrypted (A11)", async () => {
        const userKey = await importTestKey();
        vi.mocked(uploadFile).mockImplementation(async ({ name }) => ({ id: `server-${name}` }));

        await uploadPreparation({
            folders: FOLDERS,
            foldersActions: {},
            preparationId: "prep-1",
            userKey,
            vocabularyTerms: [TERM_ON_A],
            workspaceId: "ws-1",
        });

        expect(vi.mocked(uploadFile).mock.calls.every(([params]) => params.userKey === userKey)).toBe(true);
        const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
        expect(isEncryptedField(terms[0].translations.fr)).toBe(true);
        expect(await decryptField(userKey, terms[0].occurrence.filePath)).toBe("/Root/a.pdf");
        expect(JSON.stringify(terms)).not.toContain("climat");
    });

    it("attempts every file, throws the failures together, and resumes without duplicates", async () => {
        const progress = createUploadProgress();
        // a.pdf: row created, actions fail. b.pdf: fully uploaded.
        vi.mocked(uploadFile).mockImplementation(async ({ name, onFileCreated }) => {
            onFileCreated?.(`server-${name}`);
            if (name === "a.pdf") throw new Error("actions failed");
            return ({ id: `server-${name}` });
        });
        const params = {
            folders: FOLDERS,
            foldersActions: {},
            preparationId: "prep-1",
            progress,
            userKey: await importTestKey(),
            vocabularyTerms: [TERM_ON_A],
            workspaceId: "ws-1",
        };

        await expect(uploadPreparation(params)).rejects.toThrow("\"a.pdf\": actions failed");
        expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
        expect([...progress.completedFileIds]).toEqual(["b.pdf"]);

        await uploadPreparation(params);

        expect(uploadFile).toHaveBeenCalledTimes(2);
        expect(uploadActionChunks).toHaveBeenCalledTimes(1);
        expect(uploadActionChunks).toHaveBeenCalledWith(expect.objectContaining({ fileId: "server-a.pdf" }));
        expect(VOCABULARY.postBulk).toHaveBeenCalledTimes(1);
        expect([...progress.completedFileIds].sort()).toEqual(["a.pdf", "b.pdf"]);
    });
});
