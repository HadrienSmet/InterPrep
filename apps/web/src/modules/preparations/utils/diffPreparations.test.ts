import { describe, expect, it } from "vitest";

import { FolderStructure } from "@repo/types";

import { makeFileAction, makePdfMetadata, makeVocabularyTerm } from "@/test/fixtures";

import { SavedPreparation } from "../types";

import { diffPreparations, UpdatedPreparation } from "./diffPreparations";

const FOLDERS: Array<FolderStructure> = [{ Root: { "speech.pdf": makePdfMetadata("speech.pdf", { id: "file-1" }) } }];
const SAVED: SavedPreparation = {
    createdAt: "2026-01-01",
    folders: FOLDERS,
    foldersActions: { "file-1": { 0: makeFileAction() } },
    id: "prep-1",
    title: "COP 31",
    updatedAt: "2026-01-01",
    vocabulary: [makeVocabularyTerm()],
};
const unchanged = (): UpdatedPreparation => ({
    folders: SAVED.folders,
    foldersActions: SAVED.foldersActions,
    title: SAVED.title,
    vocabularyTerms: SAVED.vocabulary,
});

describe("diffPreparations", () => {
    it("produces an empty patch when nothing changed", () => {
        const patch = diffPreparations({ savedPreparation: SAVED, updatedPreparation: unchanged() });

        expect(patch).toEqual({ files: { filesToPatch: [], newFiles: [], removedFileIds: [] } });
    });

    it("includes the new title when it was edited", () => {
        const patch = diffPreparations({ savedPreparation: SAVED, updatedPreparation: { ...unchanged(), title: "COP 32" } });

        expect(patch.title).toBe("COP 32");
    });

    it("includes added and edited vocabulary terms", () => {
        const added = makeVocabularyTerm({ id: "" });

        const patch = diffPreparations({
            savedPreparation: SAVED,
            updatedPreparation: { ...unchanged(), vocabularyTerms: [...SAVED.vocabulary, added] },
        });

        expect(patch.voc).toEqual([added]);
    });

    it("includes the ids of removed vocabulary terms so deletions are persisted", () => {
        const kept = makeVocabularyTerm({ id: "term-1" });
        const removed = makeVocabularyTerm({ id: "term-2" });
        const saved: SavedPreparation = { ...SAVED, vocabulary: [kept, removed] };

        const patch = diffPreparations({
            savedPreparation: saved,
            updatedPreparation: { ...unchanged(), vocabularyTerms: [kept] },
        });

        expect(patch.vocToRemove).toEqual(["term-2"]);
        expect(patch.voc).toBeUndefined();
    });

    it("deletes a removed file and detaches its saved terms; unsaved terms of a deleted file are not sent (B18)", () => {
        const savedTerm = makeVocabularyTerm({ id: "term-1" });
        const unsavedTerm = makeVocabularyTerm({ id: "global warming", occurrence: { ...makeVocabularyTerm().occurrence, text: "global warming" } });
        const unsavedOrphan = makeVocabularyTerm({
            id: "net zero",
            occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "temporary-id-of-a-removed-new-file", text: "net zero" },
        });
        const saved: SavedPreparation = { ...SAVED, vocabulary: [savedTerm] };

        const patch = diffPreparations({
            savedPreparation: saved,
            updatedPreparation: { ...unchanged(), folders: [{ Root: {} }], vocabularyTerms: [savedTerm, unsavedTerm, unsavedOrphan] },
        });

        expect(patch.files?.removedFileIds).toEqual(["file-1"]);
        expect(patch.vocToRemove).toEqual(["term-1"]);
        expect(patch.voc).toBeUndefined();
    });

    it("keeps a saved term whose first occurrence is in another preparation's file", () => {
        const sharedTerm = makeVocabularyTerm({ id: "term-1", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "file-of-another-preparation" } });
        const saved: SavedPreparation = { ...SAVED, vocabulary: [sharedTerm] };

        const patch = diffPreparations({ savedPreparation: saved, updatedPreparation: { ...unchanged(), vocabularyTerms: [sharedTerm] } });

        expect(patch.vocToRemove).toBeUndefined();
    });
});
