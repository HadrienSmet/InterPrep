// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FolderStructure } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX } from "@/test/crypto";
import { makeFileAction, makePdfMetadata, makeVocabularyTerm } from "@/test/fixtures";
import { decryptActions, decryptField, encryptField, isEncryptedField, rememberUnreadableField, UNREADABLE_FIELD_KEYS } from "@/utils";

import { FILES } from "@/modules/files";
import { uploadActionChunks, uploadFile } from "@/modules/pdf";
import { VOCABULARY } from "@/modules/vocabulary";

import { patch as patchTitle } from "../services";

import {
    applyUploadedFileIds,
    createLiveTermRebaser,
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

const PREPARATION_ID = "prep-1";
const WORKSPACE_ID = "ws-1";
const NOT_FOUND = JSON.stringify({ error: "Not Found", message: "not linked", statusCode: 404 });

const ok = <T>(data: T) => ({ success: true as const, data });
const ko = (message: string) => ({ success: false as const, message });

const newFile = (name: string, filePath = "/Root") => ({
    filePath,
    pdfFile: { ...makePdfMetadata(name, { id: name }), actions: { 0: makeFileAction() } },
});

/** Files sent to PATCH /files, after checking that names and paths are encrypted, decrypted back for assertions */
const getSentFiles = async (userKey: CryptoKey) => {
    const output = [];
    for (const [{ body }] of vi.mocked(FILES.patchApi).mock.calls) {
        for (const file of body.files) {
            for (const value of [file.name, file.filePath]) {
                if (value) expect(isEncryptedField(value)).toBe(true);
            }
            output.push({
                ...file,
                ...(file.filePath !== undefined ? { filePath: await decryptField(userKey, file.filePath) } : {}),
                ...(file.name !== undefined ? { name: await decryptField(userKey, file.name) } : {}),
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

        it("posts added terms encrypted, without their temporary client id", async () => {
            const added = makeVocabularyTerm({ id: "climate change" });
            const edited = makeVocabularyTerm({ id: "term-9" });

            await persist({ voc: [added, edited] });

            const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(terms[0]).not.toHaveProperty("id");
            expect(terms[1].id).toBe("term-9");
            expect(terms[0].occurrence.text).not.toBe("climate change");
            expect(JSON.parse(terms[0].occurrence.text)).toHaveProperty("iv");
        });

        it("posts translations and occurrence file paths encrypted (A11)", async () => {
            await persist({ voc: [makeVocabularyTerm({ id: "term-9" })] });

            const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(isEncryptedField(terms[0].translations.fr)).toBe(true);
            expect(await decryptField(userKey, terms[0].translations.fr)).toBe("changement climatique");
            expect(await decryptField(userKey, terms[0].occurrence.filePath)).toBe("/Root/speech.pdf");
            expect(JSON.stringify(terms)).not.toContain("climat");
        });

        it("does not post terms when another step failed (creating terms is the only non-idempotent step)", async () => {
            vi.mocked(patchTitle).mockResolvedValue(ko("boom"));

            const { errors } = await persist({ title: "New", voc: [makeVocabularyTerm()] });

            expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
            expect(errors).toEqual(["title: boom", "vocabulary: not sent because a previous step failed"]);
        });
    });

    describe("unreadable values (S8)", () => {
        const PLACEHOLDER = "Unreadable item";
        const rememberUnreadable = (fieldKey: string, raw: string) => rememberUnreadableField(fieldKey, { raw, unreadable: true, value: PLACEHOLDER });

        it("sends the original title back instead of the placeholder", async () => {
            const rawTitle = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "title");
            rememberUnreadable(UNREADABLE_FIELD_KEYS.preparationTitle(PREPARATION_ID), rawTitle);

            await persist({ title: PLACEHOLDER });
            await persist({ title: "Typed title" });

            expect(vi.mocked(patchTitle).mock.calls[0][0].title).toBe(rawTitle);
            expect(await decryptField(userKey, vi.mocked(patchTitle).mock.calls[1][0].title)).toBe("Typed title");
        });

        it("sends the original file name / path back instead of the placeholders, new values encrypted", async () => {
            const rawName = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "name");
            const rawPath = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "/path");
            rememberUnreadableField(UNREADABLE_FIELD_KEYS.fileName("file-1"), { raw: rawName, unreadable: true, value: `${PLACEHOLDER} (file-1)` });
            rememberUnreadableField(UNREADABLE_FIELD_KEYS.filePath("file-1"), { raw: rawPath, unreadable: true, value: `/${PLACEHOLDER}` });

            await persist({ files: { filesToPatch: [{ filePath: `/${PLACEHOLDER}`, id: "file-1", name: `${PLACEHOLDER} (file-1)` }], newFiles: [] } });
            await persist({ files: { filesToPatch: [{ filePath: "/Moved", id: "file-1" }], newFiles: [] } });

            const [first] = vi.mocked(FILES.patchApi).mock.calls[0][0].body.files;
            expect(first).toEqual({ filePath: rawPath, id: "file-1", name: rawName });
            const [second] = vi.mocked(FILES.patchApi).mock.calls[1][0].body.files;
            expect(await decryptField(userKey, second.filePath!)).toBe("/Moved");
        });

        it("sends unreadable translations / occurrence back unchanged when a term is re-sent", async () => {
            const term = makeVocabularyTerm({ id: "term-9", translations: { en: "edited", fr: PLACEHOLDER } });
            const rawTranslation = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "traduction");
            rememberUnreadable(UNREADABLE_FIELD_KEYS.translation("term-9", "fr"), rawTranslation);
            const { pageIndex, pdfFileId } = term.occurrence;
            rememberUnreadableField(
                UNREADABLE_FIELD_KEYS.occurrenceText("term-9", pdfFileId, pageIndex),
                { raw: "{\"iv\":\"x\",\"payload\":\"y\"}", unreadable: true, value: term.occurrence.text },
            );

            await persist({ voc: [term] });

            const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
            expect(terms[0].translations.fr).toBe(rawTranslation);
            expect(await decryptField(userKey, terms[0].translations.en)).toBe("edited");
            expect(terms[0].occurrence.text).toBe("{\"iv\":\"x\",\"payload\":\"y\"}");
        });
    });

    describe("files", () => {
        it("uploads the whole actions of a patched file (so deletions are persisted) and patches its metadata", async () => {
            const actions = { 0: makeFileAction() };

            const { errors } = await persist({
                files: { filesToPatch: [{ actions: JSON.stringify(actions), id: "file-1", name: "renamed.pdf" }], newFiles: [] },
            });

            expect(errors).toEqual([]);
            const [{ actions: encrypted, fileId }] = vi.mocked(uploadActionChunks).mock.calls[0];
            expect(fileId).toBe("file-1");
            expect(await decryptActions(userKey, encrypted)).toEqual(actions);
            expect(FILES.patchApi).toHaveBeenCalledWith(expect.objectContaining({ preparationId: PREPARATION_ID }));
            expect(await getSentFiles(userKey)).toEqual([{ id: "file-1", name: "renamed.pdf" }]);
        });

        it("never sends actions (plaintext) to PATCH /files, only through the encrypted chunk upload", async () => {
            const actions = { 0: makeFileAction() };

            await persist({
                files: {
                    filesToPatch: [
                        { actions: JSON.stringify(actions), filePath: "/Moved", id: "file-1" },
                        { actions: JSON.stringify(actions), id: "file-2" },
                    ],
                    newFiles: [],
                },
            });

            expect(await getSentFiles(userKey)).toEqual([{ filePath: "/Moved", id: "file-1" }]);
            expect(JSON.stringify(vi.mocked(FILES.patchApi).mock.calls)).not.toContain("elements");
            expect(uploadActionChunks).toHaveBeenCalledTimes(2);
        });

        it("never sends a term without file (empty pdfFileId)", async () => {
            const term = makeVocabularyTerm({ occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "" } });

            const { errors } = await persist({ voc: [term] });

            expect(errors).toHaveLength(1);
            expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
        });

        it("records the server id of each new file and uses it for the terms of that file", async () => {
            vi.mocked(uploadFile).mockImplementation(async ({ onFileCreated }) => {
                onFileCreated?.("server-1");
                return ({ id: "server-1" });
            });
            const term = makeVocabularyTerm({ id: "", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "agenda.pdf" } });

            const { errors } = await persist({ files: { filesToPatch: [], newFiles: [newFile("agenda.pdf")] }, voc: [term] });

            expect(errors).toEqual([]);
            expect(uploadedFileIds.get("agenda.pdf")).toBe("server-1");
            expect(vi.mocked(VOCABULARY.postBulk).mock.calls[0][0].terms[0].occurrence.pdfFileId).toBe("server-1");
        });

        it("reports each created file at once, before its actions upload ends (B25: recorded even if the tab closes)", async () => {
            const reported: Array<Array<string>> = [];
            vi.mocked(uploadFile).mockImplementation(async ({ name, onFileCreated }) => {
                onFileCreated?.(`server-${name}`);
                if (name === "b.pdf") throw new Error("actions upload failed");
                return ({ id: `server-${name}` });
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
            expect(reported.at(-1)?.sort()).toEqual(["server-a.pdf", "server-b.pdf"]);
        });

        it("keeps going after a failed new file and reports it", async () => {
            vi.mocked(uploadFile)
                .mockRejectedValueOnce(new Error("S3 upload failed"))
                .mockResolvedValueOnce({ id: "server-2" });

            const { errors } = await persist({
                files: { filesToPatch: [{ id: "file-1", language: "fr" }], newFiles: [newFile("a.pdf"), newFile("b.pdf")] },
                title: "New title",
            });

            expect(errors).toEqual(["new file \"a.pdf\": S3 upload failed"]);
            expect(uploadFile).toHaveBeenCalledTimes(2);
            expect(vi.mocked(uploadFile).mock.calls[0][0].userKey).toBe(userKey);
            expect(patchTitle).toHaveBeenCalled();
            const [{ title }] = vi.mocked(patchTitle).mock.calls[0];
            expect(isEncryptedField(title)).toBe(true);
            expect(await decryptField(userKey, title)).toBe("New title");
            expect(FILES.patchApi).toHaveBeenCalled();
        });

        it("on retry, reuses a file created by a failed attempt instead of uploading it again", async () => {
            // First attempt: the PdfFile row is created, then the actions upload fails.
            vi.mocked(uploadFile).mockImplementationOnce(async ({ onFileCreated }) => {
                onFileCreated?.("server-1");
                throw new Error("Did not succeed to upload all the actions chunks");
            });
            const patch = { files: { filesToPatch: [], newFiles: [newFile("a.pdf", "/Moved")] } };

            const first = await persist(patch);
            const second = await persist(patch);

            expect(first.errors).toHaveLength(1);
            expect(second.errors).toEqual([]);
            expect(uploadFile).toHaveBeenCalledTimes(1);
            expect(uploadActionChunks).toHaveBeenCalledWith(expect.objectContaining({ fileId: "server-1" }));
            expect(await getSentFiles(userKey)).toEqual([{ filePath: "/Moved", id: "server-1", language: undefined, name: "a.pdf" }]);
        });

        it("refuses to post a term whose new file failed to upload", async () => {
            vi.mocked(uploadFile).mockRejectedValue(new Error("S3 upload failed"));
            const term = makeVocabularyTerm({ occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "a.pdf" } });

            const { errors } = await persist({ files: { filesToPatch: [], newFiles: [newFile("a.pdf")] }, voc: [term] });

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

        const { errors } = await persist({ files: { filesToPatch: [], newFiles: [], removedFileIds: ["file-1"] }, voc: [makeVocabularyTerm()] });

        expect(errors).toEqual(["delete file file-1: Internal server error", "vocabulary: not sent because a previous step failed"]);
        expect(VOCABULARY.postBulk).not.toHaveBeenCalled();
    });

    it("sends the client id of a new term (idempotent creation, B22)", async () => {
        const added = makeVocabularyTerm({ clientId: "client-1", id: "climate change" });

        await persist({ voc: [added] });

        const [{ terms }] = vi.mocked(VOCABULARY.postBulk).mock.calls[0];
        expect(terms[0]).not.toHaveProperty("id");
        expect(terms[0].clientId).toBe("client-1");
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
