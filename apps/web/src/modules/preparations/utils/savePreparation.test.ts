// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FolderStructure } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { makeFileAction, makePdfMetadata, makeVocabularyTerm } from "@/test/fixtures";
import {
    CIPHER_CONTEXTS,
    CipherContext,
    decryptActions,
    decryptField,
    decryptPdfFile,
    encryptField,
    encryptVocabularyTermsForApi,
    isEncryptedField,
    rememberUnreadableField,
    UNREADABLE_FIELD_KEYS,
} from "@/utils";

import { FILES } from "@/modules/files";
import { uploadActionChunks, uploadFile } from "@/modules/pdf";
import { VOCABULARY } from "@/modules/vocabulary";

import { patch as patchTitle } from "../services";

import {
    applyUploadedFileIds,
    createLiveTermRebaser,
    fetchSavedVocabulary,
    persistPreparationPatch,
    rebaseNewPreparationLiveState,
    remapActionIds,
    remapFolderIds,
    toTermsToPost,
    UploadedFileIds,
} from "./savePreparation";

vi.mock("@/modules/files", () => ({ FILES: { deleteApi: vi.fn(), patchApi: vi.fn() } }));
vi.mock("@/modules/folders", async () => ({
    ...(await import("@/modules/folders/contexts/manager/foldersManager.utils")),
    ...(await import("@/modules/folders/utils/fileContent")),
}));
vi.mock("@/modules/pdf", () => ({
    PDF_TYPE: { type: "application/pdf" },
    uploadActionChunks: vi.fn(),
    uploadFile: vi.fn(),
}));
vi.mock("@/modules/vocabulary", () => ({
    VOCABULARY: { detachFromPreparation: vi.fn(), getAllFromPreparation: vi.fn(), postBulk: vi.fn() },
}));
vi.mock("../services", () => ({ patch: vi.fn() }));

/** Every row id is a client UUID (`crypto.randomUUID()`): cipher contexts refuse anything else */
const PREPARATION_ID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const WORKSPACE_ID = "ws-1";
const FILE_1 = TEST_ROW_ID;
const FILE_2 = TEST_OTHER_ROW_ID;
const NEW_FILE_IDS: Record<string, string> = {
    "a.pdf": "0a1b2c3d-1111-4a6b-8c7d-9e0f1a2b3c4d",
    "agenda.pdf": "0a1b2c3d-2222-4a6b-8c7d-9e0f1a2b3c4d",
    "b.pdf": "0a1b2c3d-3333-4a6b-8c7d-9e0f1a2b3c4d",
};
const TERM_9 = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const CLIENT_1 = "5d2c7a10-8e4f-4b3a-9c1d-2e6f8a0b4c7d";
const NOT_FOUND = JSON.stringify({ error: "Not Found", message: "not linked", statusCode: 404 });

const ok = <T>(data: T) => ({ success: true as const, data });
const ko = (message: string) => ({ success: false as const, message });

/** A dropped file: its id is the one it got when dropped, the PdfFile row is created with it */
const newFile = (name: string, filePath = "/Root") => ({
    filePath,
    pdfFile: { ...makePdfMetadata(name, { id: NEW_FILE_IDS[name] }), actions: { 0: makeFileAction() } },
});
/** A saved term (server id) on a saved file */
const savedTerm = (overrides: Parameters<typeof makeVocabularyTerm>[0] = {}) => makeVocabularyTerm({
    id: TERM_9,
    occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: FILE_1 },
    ...overrides,
});
/** A new term: temporary id = its source text, values bound to its clientId */
const newTerm = (pdfFileId: string = FILE_1) => makeVocabularyTerm({
    clientId: CLIENT_1,
    id: "climate change",
    occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId },
});
/** The server creates each file row with the id it is given */
const keepClientId = async ({ id, onFileCreated }: { readonly id: string; readonly onFileCreated?: (id: string) => void; }) => {
    onFileCreated?.(id);
    return ({ id });
};
const decryptBound = (userKey: CryptoKey, value: string, context: CipherContext) => {
    expect(isEncryptedField(value)).toBe(true);

    return (decryptField(userKey, value, context));
};

/** Files sent to PATCH /files, after checking that names and paths are bound to their file, decrypted back for assertions */
const getSentFiles = async (userKey: CryptoKey) => {
    const output = [];
    for (const [{ body }] of vi.mocked(FILES.patchApi).mock.calls) {
        for (const file of body.files) {
            output.push({
                ...file,
                ...(file.filePath !== undefined ? { filePath: await decryptBound(userKey, file.filePath, CIPHER_CONTEXTS.filePath(file.id)) } : {}),
                ...(file.name !== undefined ? { name: await decryptBound(userKey, file.name, CIPHER_CONTEXTS.fileName(file.id)) } : {}),
            });
        }
    }

    return (output);
};

describe("persistPreparationPatch", () => {
    let userKey: CryptoKey;
    let uploadedFileIds: UploadedFileIds;
    const persist = (patch: Parameters<typeof persistPreparationPatch>[0]["patch"]) => persistPreparationPatch({
        patch,
        preparationId: PREPARATION_ID,
        uploadedFileIds,
        userKey,
        workspaceId: WORKSPACE_ID,
    });

    beforeEach(async () => {
        userKey = await importTestKey();
        uploadedFileIds = new Map();
        vi.mocked(FILES.patchApi).mockReset().mockResolvedValue(ok([]));
        vi.mocked(FILES.deleteApi).mockReset().mockResolvedValue(ok({ id: "deleted" }));
        vi.mocked(uploadActionChunks).mockReset().mockResolvedValue(undefined);
        vi.mocked(uploadFile).mockReset();
        vi.mocked(VOCABULARY.detachFromPreparation).mockReset().mockResolvedValue(ok({ ok: true }));
        vi.mocked(VOCABULARY.postBulk).mockReset().mockResolvedValue(ok([]));
        vi.mocked(patchTitle).mockReset().mockResolvedValue(ok(null));
    });

    it("sends nothing for an empty patch", async () => {
        const { errors } = await persist({ files: { filesToPatch: [], newFiles: [] } });

        expect(errors).toEqual([]);
        expect(FILES.patchApi).not.toHaveBeenCalled();
        expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
        expect(patchTitle).not.toHaveBeenCalled();
    });

    it("sends the title bound to the preparation", async () => {
        await persist({ title: "New title" });

        const [{ title }] = vi.mocked(patchTitle).mock.calls[0];
        expect(await decryptBound(userKey, title, CIPHER_CONTEXTS.preparationTitle(PREPARATION_ID))).toBe("New title");
        await expect(decryptField(userKey, title, CIPHER_CONTEXTS.preparationTitle(TEST_ROW_ID))).rejects.toThrow();
    });

    describe("vocabulary (B2)", () => {
        it("detaches every removed term", async () => {
            const { errors } = await persist({ vocToRemove: ["term-1", "term-2"] });

            expect(errors).toEqual([]);
            expect(VOCABULARY.detachFromPreparation).toHaveBeenCalledWith({ preparationId: PREPARATION_ID, termId: "term-1", workspaceId: WORKSPACE_ID });
            expect(VOCABULARY.detachFromPreparation).toHaveBeenCalledWith({ preparationId: PREPARATION_ID, termId: "term-2", workspaceId: WORKSPACE_ID });
        });

        it("treats a 404 (term not linked anymore) as already removed", async () => {
            vi.mocked(VOCABULARY.detachFromPreparation).mockResolvedValue(ko(NOT_FOUND));

            const { errors } = await persist({ vocToRemove: ["term-1"] });

            expect(errors).toEqual([]);
        });

        it("reports other detach failures", async () => {
            vi.mocked(VOCABULARY.detachFromPreparation).mockResolvedValue(ko("Internal server error"));

            const { errors } = await persist({ vocToRemove: ["term-1"] });

            expect(errors).toEqual(["detach term term-1: Internal server error"]);
        });

        it("posts an added term without its temporary id, its occurrence bound to its clientId and file", async () => {
            await persist({ voc: [newTerm(), savedTerm()] });

            const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(terms[0]).not.toHaveProperty("id");
            expect(terms[0].clientId).toBe(CLIENT_1);
            expect(terms[1].id).toBe(TERM_9);
            expect(await decryptBound(userKey, terms[0].occurrence.text, CIPHER_CONTEXTS.occurrenceText(CLIENT_1, FILE_1, 0))).toBe("climate change");
            expect(await decryptBound(userKey, terms[0].translations.fr, CIPHER_CONTEXTS.translation(CLIENT_1, "fr"))).toBe("changement climatique");
            expect(await decryptBound(userKey, terms[1].occurrence.text, CIPHER_CONTEXTS.occurrenceText(TERM_9, FILE_1, 0))).toBe("climate change");
        });

        it("posts translations and occurrence file paths bound to their term / occurrence (A11)", async () => {
            await persist({ voc: [savedTerm()] });

            const [{ terms: [term] }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(await decryptBound(userKey, term.translations.fr, CIPHER_CONTEXTS.translation(TERM_9, "fr"))).toBe("changement climatique");
            expect(await decryptBound(userKey, term.occurrence.filePath, CIPHER_CONTEXTS.occurrenceFilePath(TERM_9, FILE_1, 0))).toBe("/Root/speech.pdf");
            await expect(decryptField(userKey, term.translations.fr, CIPHER_CONTEXTS.translation(TERM_9, "en"))).rejects.toThrow();
            await expect(decryptField(userKey, term.occurrence.filePath, CIPHER_CONTEXTS.occurrenceFilePath(TERM_9, FILE_2, 0))).rejects.toThrow();
            expect(JSON.stringify(term)).not.toContain("climat");
        });

        it("does not post terms when another step failed (creating terms is the only non-idempotent step)", async () => {
            vi.mocked(patchTitle).mockResolvedValue(ko("boom"));

            const { errors } = await persist({ title: "New", voc: [savedTerm()] });

            expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
            expect(errors).toEqual(["title: boom", "vocabulary: not sent because a previous step failed"]);
        });
    });

    describe("unreadable values (S8, anti-laundering)", () => {
        const PLACEHOLDER = "Unreadable item";
        const rememberUnreadable = (fieldKey: string, raw: string, shown = PLACEHOLDER) => (
            rememberUnreadableField(fieldKey, { raw, unreadable: true, value: shown })
        );

        it.each([
            ["a plaintext value injected server-side", async () => "Click here to renew your password"],
            ["an unbound v1 envelope", async () => "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w"],
            ["an envelope of another key", async () => encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "title", CIPHER_CONTEXTS.preparationTitle(PREPARATION_ID))],
        ])("sends the original title back unchanged, never re-encrypted (%s)", async (_label, makeRaw) => {
            const rawTitle = await makeRaw();
            rememberUnreadable(UNREADABLE_FIELD_KEYS.preparationTitle(PREPARATION_ID), rawTitle);

            await persist({ title: PLACEHOLDER });
            await persist({ title: "Typed title" });

            expect(vi.mocked(patchTitle).mock.calls[0][0].title).toBe(rawTitle);
            const typed = vi.mocked(patchTitle).mock.calls[1][0].title;
            expect(await decryptBound(userKey, typed, CIPHER_CONTEXTS.preparationTitle(PREPARATION_ID))).toBe("Typed title");
        });

        it("sends the original file name / path back unchanged instead of the placeholders, new values bound", async () => {
            const rawName = "phishing.pdf";
            const rawPath = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
            rememberUnreadable(UNREADABLE_FIELD_KEYS.fileName(FILE_1), rawName, `${PLACEHOLDER} (file-1)`);
            rememberUnreadable(UNREADABLE_FIELD_KEYS.filePath(FILE_1), rawPath, `/${PLACEHOLDER}`);

            await persist({ files: { filesToPatch: [{ filePath: `/${PLACEHOLDER}`, id: FILE_1, name: `${PLACEHOLDER} (file-1)` }], newFiles: [] } });
            await persist({ files: { filesToPatch: [{ filePath: "/Moved", id: FILE_1 }], newFiles: [] } });

            const [first] = vi.mocked(FILES.patchApi).mock.calls[0][0].body.files;
            expect(first).toEqual({ filePath: rawPath, id: FILE_1, name: rawName });
            const [second] = vi.mocked(FILES.patchApi).mock.calls[1][0].body.files;
            expect(await decryptBound(userKey, second.filePath!, CIPHER_CONTEXTS.filePath(FILE_1))).toBe("/Moved");
        });

        it("sends unreadable translations / occurrence back unchanged when a term is re-sent", async () => {
            const term = savedTerm({ translations: { en: "edited", fr: PLACEHOLDER } });
            const rawTranslation = "injected translation";
            rememberUnreadable(UNREADABLE_FIELD_KEYS.translation(TERM_9, "fr"), rawTranslation);
            const { pageIndex, pdfFileId } = term.occurrence;
            rememberUnreadable(UNREADABLE_FIELD_KEYS.occurrenceText(TERM_9, pdfFileId, pageIndex), "{\"iv\":\"x\",\"payload\":\"y\"}", term.occurrence.text);

            await persist({ voc: [term] });

            const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(terms[0].translations.fr).toBe(rawTranslation);
            expect(await decryptBound(userKey, terms[0].translations.en, CIPHER_CONTEXTS.translation(TERM_9, "en"))).toBe("edited");
            expect(terms[0].occurrence.text).toBe("{\"iv\":\"x\",\"payload\":\"y\"}");
        });
    });

    describe("files", () => {
        it("uploads the whole actions of a patched file (bound to it) and patches its metadata", async () => {
            const actions = { 0: makeFileAction() };

            const { errors } = await persist({
                files: { filesToPatch: [{ actions: JSON.stringify(actions), id: FILE_1, name: "renamed.pdf" }], newFiles: [] },
            });

            expect(errors).toEqual([]);
            const [{ actions: encrypted, fileId }] = vi.mocked(uploadActionChunks).mock.calls[0];
            expect(fileId).toBe(FILE_1);
            expect(isEncryptedField(encrypted)).toBe(true);
            expect(await decryptActions(userKey, encrypted, FILE_1)).toEqual(actions);
            await expect(decryptActions(userKey, encrypted, FILE_2)).rejects.toThrow();
            expect(FILES.patchApi).toHaveBeenCalledWith(expect.objectContaining({ preparationId: PREPARATION_ID }));
            expect(await getSentFiles(userKey)).toEqual([{ id: FILE_1, name: "renamed.pdf" }]);
        });

        it("never sends actions (plaintext) to PATCH /files, only through the encrypted chunk upload", async () => {
            const actions = { 0: makeFileAction() };

            await persist({
                files: {
                    filesToPatch: [
                        { actions: JSON.stringify(actions), filePath: "/Moved", id: FILE_1 },
                        { actions: JSON.stringify(actions), id: FILE_2 },
                    ],
                    newFiles: [],
                },
            });

            expect(await getSentFiles(userKey)).toEqual([{ filePath: "/Moved", id: FILE_1 }]);
            expect(JSON.stringify(vi.mocked(FILES.patchApi).mock.calls)).not.toContain("elements");
            expect(uploadActionChunks).toHaveBeenCalledTimes(2);
        });

        it("never sends a term without file (empty pdfFileId)", async () => {
            const { errors } = await persist({ voc: [savedTerm({ occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "" } })] });

            expect(errors).toHaveLength(1);
            expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
        });

        it("creates a new file with its client id (server id = client id), PDF and actions bound to it, and uses it for its terms", async () => {
            const fileId = NEW_FILE_IDS["agenda.pdf"];
            vi.mocked(uploadFile).mockImplementation(keepClientId);

            const { errors } = await persist({ files: { filesToPatch: [], newFiles: [newFile("agenda.pdf")] }, voc: [newTerm(fileId)] });

            expect(errors).toEqual([]);
            expect(uploadedFileIds.get(fileId)).toBe(fileId);
            const [{ actions, file, id }] = vi.mocked(uploadFile).mock.calls[0];
            expect(id).toBe(fileId);
            expect(await decryptActions(userKey, actions, fileId)).toEqual({ 0: makeFileAction() });
            expect(await (await decryptPdfFile(file, userKey, fileId)).text()).toBe("%PDF");
            await expect(decryptPdfFile(file, userKey, FILE_1)).rejects.toThrow();
            const [{ terms: [term] }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(term.occurrence.pdfFileId).toBe(fileId);
            expect(await decryptBound(userKey, term.occurrence.text, CIPHER_CONTEXTS.occurrenceText(CLIENT_1, fileId, 0))).toBe("climate change");
        });

        it("reports each created file at once, before its actions upload ends (B25: recorded even if the tab closes)", async () => {
            const reported: Array<Array<string>> = [];
            vi.mocked(uploadFile).mockImplementation(async ({ id, name, onFileCreated }) => {
                onFileCreated?.(id);
                if (name === "b.pdf") throw new Error("actions upload failed");
                return ({ id });
            });

            const { errors } = await persistPreparationPatch({
                onFileCreated: (ids) => reported.push([...ids.values()]),
                patch: { files: { filesToPatch: [], newFiles: [newFile("a.pdf"), newFile("b.pdf")] } },
                preparationId: PREPARATION_ID,
                uploadedFileIds,
                userKey,
                workspaceId: WORKSPACE_ID,
            });

            expect(errors).toEqual(["new file \"b.pdf\": actions upload failed"]);
            expect(reported.at(-1)?.sort()).toEqual([NEW_FILE_IDS["a.pdf"], NEW_FILE_IDS["b.pdf"]].sort());
        });

        it("keeps going after a failed new file and reports it", async () => {
            vi.mocked(uploadFile)
                .mockRejectedValueOnce(new Error("S3 upload failed"))
                .mockResolvedValueOnce({ id: NEW_FILE_IDS["b.pdf"] });

            const { errors } = await persist({
                files: { filesToPatch: [{ id: FILE_1, language: "fr" }], newFiles: [newFile("a.pdf"), newFile("b.pdf")] },
                title: "New title",
            });

            expect(errors).toEqual(["new file \"a.pdf\": S3 upload failed"]);
            expect(uploadFile).toHaveBeenCalledTimes(2);
            expect(vi.mocked(uploadFile).mock.calls[0][0].userKey).toBe(userKey);
            expect(patchTitle).toHaveBeenCalled();
            expect(FILES.patchApi).toHaveBeenCalled();
        });

        it("on retry, reuses a file created by a failed attempt instead of uploading it again", async () => {
            const fileId = NEW_FILE_IDS["a.pdf"];
            // First attempt: the PdfFile row is created, then the actions upload fails.
            vi.mocked(uploadFile).mockImplementationOnce(async ({ id, onFileCreated }) => {
                onFileCreated?.(id);
                throw new Error("Did not succeed to upload all the actions chunks");
            });
            const patch = { files: { filesToPatch: [], newFiles: [newFile("a.pdf", "/Moved")] } };

            const first = await persist(patch);
            const second = await persist(patch);

            expect(first.errors).toHaveLength(1);
            expect(second.errors).toEqual([]);
            expect(uploadFile).toHaveBeenCalledTimes(1);
            const [{ actions, fileId: resentFileId }] = vi.mocked(uploadActionChunks).mock.calls[0];
            expect(resentFileId).toBe(fileId);
            expect(await decryptActions(userKey, actions, fileId)).toEqual({ 0: makeFileAction() });
            expect(await getSentFiles(userKey)).toEqual([{ filePath: "/Moved", id: fileId, language: undefined, name: "a.pdf" }]);
        });

        it("refuses to post a term whose new file failed to upload", async () => {
            vi.mocked(uploadFile).mockRejectedValue(new Error("S3 upload failed"));

            const { errors } = await persist({ files: { filesToPatch: [], newFiles: [newFile("a.pdf")] }, voc: [newTerm(NEW_FILE_IDS["a.pdf"])] });

            expect(errors).toHaveLength(2);
            expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
        });
    });
});

describe("persistPreparationPatch — deleted files (B18)", () => {
    const persist = async (patch: Parameters<typeof persistPreparationPatch>[0]["patch"]) => persistPreparationPatch({
        patch,
        preparationId: PREPARATION_ID,
        uploadedFileIds: new Map(),
        userKey: await importTestKey(),
        workspaceId: WORKSPACE_ID,
    });

    beforeEach(() => {
        vi.mocked(FILES.deleteApi).mockReset().mockResolvedValue(ok({ id: "deleted" }));
        vi.mocked(VOCABULARY.detachFromPreparation).mockReset().mockResolvedValue(ok({ ok: true }));
        vi.mocked(VOCABULARY.postBulk).mockReset().mockResolvedValue(ok([]));
    });

    it("deletes every removed file", async () => {
        const { errors } = await persist({ files: { filesToPatch: [], newFiles: [], removedFileIds: ["file-1", "file-2"] } });

        expect(errors).toEqual([]);
        expect(FILES.deleteApi).toHaveBeenCalledWith({ fileId: "file-1", preparationId: PREPARATION_ID });
        expect(FILES.deleteApi).toHaveBeenCalledWith({ fileId: "file-2", preparationId: PREPARATION_ID });
    });

    it("treats a 404 (already deleted) as done", async () => {
        vi.mocked(FILES.deleteApi).mockResolvedValue(ko(NOT_FOUND));

        const { errors } = await persist({ files: { filesToPatch: [], newFiles: [], removedFileIds: ["file-1"] } });

        expect(errors).toEqual([]);
    });

    it("reports other failures and then does not post terms", async () => {
        vi.mocked(FILES.deleteApi).mockResolvedValue(ko("Internal server error"));

        const { errors } = await persist({ files: { filesToPatch: [], newFiles: [], removedFileIds: ["file-1"] }, voc: [savedTerm()] });

        expect(errors).toEqual(["delete file file-1: Internal server error", "vocabulary: not sent because a previous step failed"]);
        expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
    });

    it("sends the client id of a new term (idempotent creation, B22)", async () => {
        await persist({ voc: [newTerm()] });

        const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
        expect(terms[0]).not.toHaveProperty("id");
        expect(terms[0].clientId).toBe(CLIENT_1);
    });
});

describe("live state rebase after a save (B20 / B21)", () => {
    const uploadedFileIds: UploadedFileIds = new Map([["temp-1", "server-file-1"]]);
    const newTerm = makeVocabularyTerm({
        clientId: "client-1",
        id: "climate change",
        occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "temp-1" },
    });
    const savedNewTerm = makeVocabularyTerm({
        clientId: "client-1",
        id: "server-term-1",
        occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "server-file-1" },
    });
    const existingTerm = makeVocabularyTerm({ id: "term-9", occurrence: { ...makeVocabularyTerm().occurrence, text: "net zero" } });

    const rebase = createLiveTermRebaser({
        removedFileIds: ["deleted-file"],
        saved: [savedNewTerm, existingTerm],
        sent: [newTerm, existingTerm],
        uploadedFileIds,
    });

    it("replaces an unchanged live term by its saved version (server id, found by client id)", () => {
        expect(rebase({ ...newTerm })).toBe(savedNewTerm);
        expect(rebase({ ...existingTerm })).toBe(existingTerm);
    });

    it("keeps an edit made during the save, with the server ids, so the next diff sends it", () => {
        const editedDuringSave = { ...newTerm, translations: { fr: "dérèglement climatique" } };

        expect(rebase(editedDuringSave)).toEqual({
            ...editedDuringSave,
            id: "server-term-1",
            occurrence: { ...editedDuringSave.occurrence, pdfFileId: "server-file-1" },
        });
    });

    it("keeps a term added during the save as unsaved (only its file id is remapped)", () => {
        const addedDuringSave = makeVocabularyTerm({
            clientId: "client-2",
            id: "carbon tax",
            occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "temp-1", text: "carbon tax" },
        });

        expect(rebase(addedDuringSave)).toEqual({ ...addedDuringSave, occurrence: { ...addedDuringSave.occurrence, pdfFileId: "server-file-1" } });
    });

    it("drops the terms of a file deleted by the save", () => {
        expect(rebase(makeVocabularyTerm({ occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "deleted-file" } }))).toBeNull();
    });

    it("remaps file ids in the live folders and actions, keeping files added during the save", () => {
        const savedFile = makePdfMetadata("a.pdf", { id: "temp-1" });
        const addedDuringSave = makePdfMetadata("b.pdf", { id: "temp-2" });
        const live: Array<FolderStructure> = [{ Root: { "a.pdf": savedFile, "b.pdf": addedDuringSave } }];

        expect(remapFolderIds(live, uploadedFileIds)).toEqual([{ Root: { "a.pdf": { ...savedFile, id: "server-file-1" }, "b.pdf": addedDuringSave } }]);
        expect(remapActionIds({ "temp-1": {}, "temp-2": {} }, uploadedFileIds)).toEqual({ "server-file-1": {}, "temp-2": {} });
    });
});

describe("rebaseNewPreparationLiveState (B25: edits during the first save of a new preparation)", () => {
    const uploadedFileIds: UploadedFileIds = new Map([["temp-1", "server-file-1"]]);
    const sentTerm = makeVocabularyTerm({ clientId: "client-1", id: "climate change", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "temp-1" } });
    const savedTerm = makeVocabularyTerm({ clientId: "client-1", id: "server-term-1", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "server-file-1" } });

    it("carries over the live edits with the server ids, so the next save sends them", () => {
        const addedDuringSave = makeVocabularyTerm({ clientId: "client-2", id: "carbon tax", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "temp-1" } });
        const live = {
            folders: [{ Root: { "a.pdf": makePdfMetadata("a.pdf", { id: "temp-1" }), "b.pdf": makePdfMetadata("b.pdf", { id: "temp-2" }) } }],
            foldersActions: { "temp-1": { 1: makeFileAction() }, "temp-2": {} },
            title: "Renamed during the save",
            vocabulary: [{ ...sentTerm }, addedDuringSave],
        };

        const carried = rebaseNewPreparationLiveState({ live, saved: [savedTerm], sent: [sentTerm], uploadedFileIds });

        expect(carried.title).toBe("Renamed during the save");
        expect(carried.vocabulary).toEqual([savedTerm, { ...addedDuringSave, occurrence: { ...addedDuringSave.occurrence, pdfFileId: "server-file-1" } }]);
        expect(Object.keys(carried.foldersActions).sort()).toEqual(["server-file-1", "temp-2"]);
        expect((carried.folders[0].Root as FolderStructure)["a.pdf"]).toMatchObject({ id: "server-file-1" });
        expect((carried.folders[0].Root as FolderStructure)["b.pdf"]).toMatchObject({ id: "temp-2" });
    });
});

describe("applyUploadedFileIds", () => {
    const speech = makePdfMetadata("speech.pdf", { id: "speech.pdf" });
    const saved = makePdfMetadata("saved.pdf", { id: "server-0" });
    const folders: Array<FolderStructure> = [{ Root: { "speech.pdf": speech, Sub: { "saved.pdf": saved } } }];

    it("replaces client ids by server ids in folders, actions and vocabulary", () => {
        const term = makeVocabularyTerm({ occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "speech.pdf" } });
        const otherTerm = makeVocabularyTerm({ id: "term-2", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "server-0" } });

        const result = applyUploadedFileIds({
            folders,
            foldersActions: { "speech.pdf": { 0: makeFileAction() }, "server-0": {} },
            vocabulary: [term, otherTerm],
        }, new Map([["speech.pdf", "server-1"]]));

        expect(result.folders[0]).toEqual({ Root: { "speech.pdf": { ...speech, id: "server-1" }, Sub: { "saved.pdf": saved } } });
        expect(Object.keys(result.foldersActions).sort()).toEqual(["server-0", "server-1"]);
        expect(result.vocabulary[0].occurrence.pdfFileId).toBe("server-1");
        expect(result.vocabulary[1]).toBe(otherTerm);
    });

    it("returns the content untouched when nothing was uploaded", () => {
        const content = { folders, foldersActions: {}, vocabulary: [] };

        expect(applyUploadedFileIds(content, new Map())).toBe(content);
    });
});

describe("toTermsToPost", () => {
    it("drops the temporary id (source text) of new terms only", () => {
        const added = makeVocabularyTerm({ id: "climate change" });
        const saved = makeVocabularyTerm({ id: "term-1" });

        expect(toTermsToPost([added, saved])).toEqual([
            { color: added.color, occurrence: added.occurrence, translations: added.translations },
            saved,
        ]);
    });
});

describe("fetchSavedVocabulary", () => {
    it("reads terms bound to their row; a value moved from another term shows the placeholder", async () => {
        const userKey = await importTestKey();
        const [term, other] = await encryptVocabularyTermsForApi(userKey, [
            savedTerm(),
            savedTerm({ id: CLIENT_1, translations: { fr: "autre" } }),
        ]);
        vi.mocked(VOCABULARY.getAllFromPreparation).mockResolvedValue(ok([term, { ...other, translations: term.translations }]));
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        const saved = await fetchSavedVocabulary(WORKSPACE_ID, PREPARATION_ID, userKey, "Unreadable item");

        expect(saved?.[0].translations.fr).toBe("changement climatique");
        expect(saved?.[0].occurrence.text).toBe("climate change");
        expect(saved?.[1].translations.fr).toBe("Unreadable item");
        expect(saved?.[1].occurrence.text).toBe("climate change");
    });
});
