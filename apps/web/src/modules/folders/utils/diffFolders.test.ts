import { describe, expect, it } from "vitest";

import { ElementAction, FilesActionsStore, FolderStructure, PdfMetadata } from "@repo/types";

import { makeFileAction, makeNote, makePdfMetadata } from "@/test/fixtures";

import { diffFolderStructures } from "./diffFolders";

const speech = makePdfMetadata("speech.pdf", { id: "file-1" });
const BEFORE_FOLDERS: Array<FolderStructure> = [{ Root: { "speech.pdf": speech } }];
const BEFORE_ACTIONS: FilesActionsStore = { "file-1": { 0: makeFileAction() } };

const diffAgainstSaved = (folders: Array<FolderStructure>, actions: FilesActionsStore = BEFORE_ACTIONS) => (
    diffFolderStructures({
        before: { actions: BEFORE_ACTIONS, folders: BEFORE_FOLDERS },
        after: { actions, folders },
    })
);
const withSpeech = (overrides: Partial<PdfMetadata>): PdfMetadata => ({ ...speech, ...overrides });

describe("diffFolderStructures", () => {
    it("reports nothing when the structure and actions are unchanged", () => {
        expect(diffAgainstSaved(BEFORE_FOLDERS)).toEqual({ newFiles: [], filesToPatch: [], removedFileIds: [] });
    });

    it("reports a saved file missing from the structure as removed (B18)", () => {
        const delta = diffAgainstSaved([{ Root: {} }]);

        expect(delta.removedFileIds).toEqual(["file-1"]);
        expect(delta.newFiles).toEqual([]);
        expect(delta.filesToPatch).toEqual([]);
    });

    it("does not report a moved or renamed file as removed", () => {
        expect(diffAgainstSaved([{ Other: { "keynote.pdf": withSpeech({ name: "keynote.pdf" }) } }]).removedFileIds).toEqual([]);
    });

    it("reports an unknown file as new, with its parent folder path", () => {
        const added = makePdfMetadata("agenda.pdf", { id: "file-2" });

        const delta = diffAgainstSaved([{ Root: { "speech.pdf": speech, Annexes: { "agenda.pdf": added } } }]);

        expect(delta.newFiles).toEqual([{ filePath: "/Root/Annexes", pdfFile: { ...added, actions: {} } }]);
        expect(delta.filesToPatch).toEqual([]);
    });

    it("patches the parent path when a file is moved", () => {
        const delta = diffAgainstSaved([{ Root: { Moved: { "speech.pdf": speech } } }]);

        expect(delta.filesToPatch).toEqual([{ id: "file-1", filePath: "/Root/Moved" }]);
    });

    it("patches the name when a file is renamed", () => {
        const delta = diffAgainstSaved([{ Root: { "keynote.pdf": withSpeech({ name: "keynote.pdf" }) } }]);

        expect(delta.filesToPatch).toEqual([{ id: "file-1", name: "keynote.pdf" }]);
    });

    it("patches the language only when it is assigned for the first time", () => {
        const delta = diffAgainstSaved([{ Root: { "speech.pdf": withSpeech({ language: "de" }) } }]);

        expect(delta.filesToPatch).toEqual([{ id: "file-1", language: "de" }]);
    });

    it("ignores a language change once a language was already saved", () => {
        const saved = withSpeech({ language: "en" });

        const delta = diffFolderStructures({
            before: { actions: BEFORE_ACTIONS, folders: [{ Root: { "speech.pdf": saved } }] },
            after: { actions: BEFORE_ACTIONS, folders: [{ Root: { "speech.pdf": withSpeech({ language: "de" }) } }] },
        });

        expect(delta.filesToPatch).toEqual([]);
    });

    it("sends the full serialised actions when a page gets new drawings", () => {
        // The diff only counts elements, their content is irrelevant here.
        const drawing = { type: "path" } as unknown as ElementAction;
        const actions: FilesActionsStore = { "file-1": { 0: makeFileAction({ elements: [drawing] }) } };

        const delta = diffAgainstSaved(BEFORE_FOLDERS, actions);

        expect(delta.filesToPatch).toEqual([{ id: "file-1", actions: JSON.stringify(actions["file-1"]) }]);
    });

    it("sends the actions when a new annotated page appears", () => {
        const actions: FilesActionsStore = { "file-1": { 0: makeFileAction(), 4: makeFileAction() } };

        const delta = diffAgainstSaved(BEFORE_FOLDERS, actions);

        expect(delta.filesToPatch[0].actions).toBe(JSON.stringify(actions["file-1"]));
    });

    it("sends the actions when the text of an existing note is edited", () => {
        const before: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [makeNote()] }) } };
        const after: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [makeNote({ note: "Edited" })] }) } };

        const delta = diffFolderStructures({
            before: { actions: before, folders: BEFORE_FOLDERS },
            after: { actions: after, folders: BEFORE_FOLDERS },
        });

        expect(delta.filesToPatch).toEqual([{ id: "file-1", actions: JSON.stringify(after["file-1"]) }]);
    });

    it("combines move, rename and actions changes into a single patch", () => {
        const actions: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [makeNote()] }) } };

        const delta = diffAgainstSaved([{ Archive: { "old.pdf": withSpeech({ name: "old.pdf" }) } }], actions);

        expect(delta.filesToPatch).toEqual([{
            id: "file-1",
            filePath: "/Archive",
            name: "old.pdf",
            actions: JSON.stringify(actions["file-1"]),
        }]);
    });

    describe("deletions and edits (the server replaces the whole actions of a file)", () => {
        const drawing = (id: string) => ({ type: "path", id } as unknown as ElementAction);
        const diffActions = (before: FilesActionsStore, after: FilesActionsStore) => diffFolderStructures({
            before: { actions: before, folders: BEFORE_FOLDERS },
            after: { actions: after, folders: BEFORE_FOLDERS },
        });

        it("sends the actions when a drawing is removed", () => {
            const before: FilesActionsStore = { "file-1": { 0: makeFileAction({ elements: [drawing("a"), drawing("b")] }) } };
            const after: FilesActionsStore = { "file-1": { 0: makeFileAction({ elements: [drawing("a")] }) } };

            expect(diffActions(before, after).filesToPatch).toEqual([{ id: "file-1", actions: JSON.stringify(after["file-1"]) }]);
        });

        it("sends the actions when a note is removed", () => {
            const before: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [makeNote()] }) } };
            const after: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [] }) } };

            expect(diffActions(before, after).filesToPatch).toEqual([{ id: "file-1", actions: JSON.stringify(after["file-1"]) }]);
        });

        it("sends the actions when a whole annotated page is removed", () => {
            const before: FilesActionsStore = { "file-1": { 0: makeFileAction(), 2: makeFileAction({ elements: [drawing("a")] }) } };
            const after: FilesActionsStore = { "file-1": { 0: makeFileAction() } };

            expect(diffActions(before, after).filesToPatch).toEqual([{ id: "file-1", actions: "{\"0\":{\"elements\":[]}}" }]);
        });

        it("sends the actions when all actions of a file are removed", () => {
            const before: FilesActionsStore = { "file-1": { 0: makeFileAction({ elements: [drawing("a")] }) } };

            expect(diffActions(before, {}).filesToPatch).toEqual([{ id: "file-1", actions: "{}" }]);
        });

        it("sends the actions when a drawing is replaced by another one (same count)", () => {
            const before: FilesActionsStore = { "file-1": { 0: makeFileAction({ elements: [drawing("a")] }) } };
            const after: FilesActionsStore = { "file-1": { 0: makeFileAction({ elements: [drawing("b")] }) } };

            expect(diffActions(before, after).filesToPatch).toHaveLength(1);
        });

        it("sends the actions when a note is moved", () => {
            const before: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [makeNote()] }) } };
            const after: FilesActionsStore = { "file-1": { 0: makeFileAction({ generatedResources: [makeNote({ y: 300 })] }) } };

            expect(diffActions(before, after).filesToPatch).toHaveLength(1);
        });

        it("ignores a mere difference of key order", () => {
            const before: FilesActionsStore = { "file-1": { 0: { elements: [], references: [] } } };
            const after: FilesActionsStore = { "file-1": { 0: { references: [], elements: [] } } };

            expect(diffActions(before, after).filesToPatch).toEqual([]);
        });
    });
});
