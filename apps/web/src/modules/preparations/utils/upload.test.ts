// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FolderStructure } from "@repo/types";

import { importTestKey, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeFileAction, makePdfMetadata, makeVocabularyTerm } from "@/test/fixtures";
import { CIPHER_CONTEXTS, decryptActions, decryptField, decryptPdfFile, isEncryptedFieldV2 } from "@/utils";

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
/** Ids the files got when dropped (`crypto.randomUUID()`) */
const FILE_A = TEST_ROW_ID;
const FILE_B = TEST_OTHER_ROW_ID;
const TERM_CLIENT_ID = "5d2c7a10-8e4f-4b3a-9c1d-2e6f8a0b4c7d";
const FOLDERS: Array<FolderStructure> = [{
    Root: {
        "a.pdf": makePdfMetadata("a.pdf", { id: FILE_A }),
        "b.pdf": makePdfMetadata("b.pdf", { id: FILE_B }),
    },
}];
/** A new term: its temporary id is its source text, its values are bound to its clientId */
const TERM_ON_A = makeVocabularyTerm({
    clientId: TERM_CLIENT_ID,
    id: "climate change",
    occurrence: { ...makeVocabularyTerm().occurrence, filePath: "/Root/a.pdf", pdfFileId: "" },
});
/** The server creates each row with the id it is given */
const keepClientId = async ({ id }: { readonly id: string; }) => ({ id });

describe("uploadPreparation", () => {
    beforeEach(() => {
        vi.mocked(uploadFile).mockReset();
        vi.mocked(uploadActionChunks).mockReset().mockResolvedValue(undefined);
        vi.mocked(VOCABULARY.postBulk).mockReset().mockResolvedValue(ok([]));
    });

    it("creates every file with its client id and posts each file's terms with that id (server id = client id)", async () => {
        vi.mocked(uploadFile).mockImplementation(keepClientId);

        await uploadPreparation({
            folders: FOLDERS,
            foldersActions: {},
            preparationId: "prep-1",
            userKey: await importTestKey(),
            vocabularyTerms: [TERM_ON_A],
            workspaceId: "ws-1",
        });

        expect(vi.mocked(uploadFile).mock.calls.map(([params]) => params.id).sort()).toEqual([FILE_A, FILE_B].sort());
        const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
        expect(terms[0].occurrence.pdfFileId).toBe(FILE_A);
        expect(terms[0].id).toBeUndefined();
        expect(terms[0].clientId).toBe(TERM_CLIENT_ID);
    });

    it("binds the PDF bytes and the actions (one enc:v2 envelope) to the client file id", async () => {
        const userKey = await importTestKey();
        const actions = { 0: makeFileAction() };
        vi.mocked(uploadFile).mockImplementation(keepClientId);

        await uploadPreparation({
            folders: FOLDERS,
            foldersActions: { [FILE_A]: actions },
            preparationId: "prep-1",
            userKey,
            vocabularyTerms: [],
            workspaceId: "ws-1",
        });

        const [params] = vi.mocked(uploadFile).mock.calls.find(([call]) => call.id === FILE_A)!;
        expect(isEncryptedFieldV2(params.actions)).toBe(true);
        expect(await decryptActions(userKey, params.actions, FILE_A)).toEqual(actions);
        await expect(decryptActions(userKey, params.actions, FILE_B)).rejects.toThrow();
        expect(await (await decryptPdfFile(params.file, userKey, FILE_A)).text()).toBe("%PDF");
        await expect(decryptPdfFile(params.file, userKey, FILE_B)).rejects.toThrow();
    });

    it("passes the key to uploadFile and posts terms bound to their clientId and occurrence (A11)", async () => {
        const userKey = await importTestKey();
        vi.mocked(uploadFile).mockImplementation(keepClientId);

        await uploadPreparation({
            folders: FOLDERS,
            foldersActions: {},
            preparationId: "prep-1",
            userKey,
            vocabularyTerms: [TERM_ON_A],
            workspaceId: "ws-1",
        });

        expect(vi.mocked(uploadFile).mock.calls.every(([params]) => params.userKey === userKey)).toBe(true);
        const [{ terms: [term] }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
        expect(isEncryptedFieldV2(term.translations.fr)).toBe(true);
        expect(await decryptField(userKey, term.translations.fr, CIPHER_CONTEXTS.translation(TERM_CLIENT_ID, "fr"))).toBe("changement climatique");
        expect(await decryptField(userKey, term.occurrence.filePath, CIPHER_CONTEXTS.occurrenceFilePath(TERM_CLIENT_ID, FILE_A, 0))).toBe("/Root/a.pdf");
        expect(await decryptField(userKey, term.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TERM_CLIENT_ID, FILE_A, 0))).toBe("climate change");
        await expect(decryptField(userKey, term.occurrence.text, CIPHER_CONTEXTS.occurrenceText(TERM_CLIENT_ID, FILE_B, 0))).rejects.toThrow();
        expect(JSON.stringify(term)).not.toContain("climat");
    });

    it("attempts every file, throws the failures together, and resumes without duplicates", async () => {
        const progress = createUploadProgress();
        // a.pdf: row created, actions fail. b.pdf: fully uploaded.
        vi.mocked(uploadFile).mockImplementation(async ({ id, name, onFileCreated }) => {
            onFileCreated?.(id);
            if (name === "a.pdf") throw new Error("actions failed");
            return ({ id });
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
        expect([...progress.completedFileIds]).toEqual([FILE_B]);
        expect(progress.fileIds.get(FILE_A)).toBe(FILE_A);

        await uploadPreparation(params);

        expect(uploadFile).toHaveBeenCalledTimes(2);
        expect(uploadActionChunks).toHaveBeenCalledTimes(1);
        expect(uploadActionChunks).toHaveBeenCalledWith(expect.objectContaining({ fileId: FILE_A }));
        expect(VOCABULARY.postBulk).toHaveBeenCalledTimes(1);
        expect([...progress.completedFileIds].sort()).toEqual([FILE_A, FILE_B].sort());
    });
});
