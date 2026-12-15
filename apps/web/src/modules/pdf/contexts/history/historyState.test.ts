import { describe, expect, it } from "vitest";

import { ColorKind, ElementAction, GENERATED_RESOURCES, HistoryAction } from "@repo/types";

import { INLINE_YELLOW, makeFileAction, makeNote, makeVocabularyTerm } from "@/test/fixtures";

import {
    findCreatedTermId,
    appendHistoryAction,
    computePageActions,
    findNoteActionIndex,
    getAppliedIndex,
    getSavedPageElements,
    getVocabularyChanges,
    isSameNote,
    setNoteTextInAction,
    setNoteTextInResources,
} from "./historyState";

const drawing = (id: string) => ({ type: "path", id } as unknown as ElementAction);
const drawAction = (id: string): HistoryAction => ({ elements: [drawing(id)] });
const noteAction = (note = makeNote()): HistoryAction => ({
    elements: [],
    resourceToGenerate: { type: GENERATED_RESOURCES.NOTE, element: note },
});
const vocabularyAction = (text: string): HistoryAction => ({
    elements: [],
    resourceToGenerate: {
        type: GENERATED_RESOURCES.VOCABULARY,
        element: { ...makeVocabularyTerm({ id: text }), occurrence: { ...makeVocabularyTerm().occurrence, text } },
    },
});
const PANEL = { colors: [{ id: "swatch-1", name: "Red", value: "rgb(255, 0, 0)" }], id: "panel-1", name: "Panel" };

describe("historyState", () => {
    describe("appendHistoryAction", () => {
        it("appends to an empty history", () => {
            expect(appendHistoryAction([], -1, drawAction("a"))).toEqual({ historyIndex: 0, userActions: [drawAction("a")] });
        });

        it("drops the undone actions after the current index", () => {
            const actions = [drawAction("a"), drawAction("b"), drawAction("c")];

            const next = appendHistoryAction(actions, 0, drawAction("d"));

            expect(next).toEqual({ historyIndex: 1, userActions: [drawAction("a"), drawAction("d")] });
            expect(actions).toHaveLength(3);
        });

        it("replaces everything when all actions were undone", () => {
            expect(appendHistoryAction([drawAction("a")], -1, drawAction("b")).userActions).toEqual([drawAction("b")]);
        });
    });

    describe("getSavedPageElements", () => {
        it("copies the saved actions of the page, defaulting missing arrays", () => {
            const saved = makeFileAction({ elements: [drawing("a")] });

            const result = getSavedPageElements({ 2: saved }, 2);

            expect(result).toEqual({ elements: [drawing("a")], generatedResources: [], references: [] });
            expect(result.elements).not.toBe(saved.elements);
        });

        it("returns empty arrays for a page without actions", () => {
            expect(getSavedPageElements({}, 1)).toEqual({ elements: [], generatedResources: [], references: [] });
        });
    });

    describe("computePageActions", () => {
        const saved = { elements: [drawing("saved")], generatedResources: [], references: [] };
        const actions = [drawAction("a"), noteAction(), drawAction("b")];

        it("adds the user actions up to the applied index to the saved elements", () => {
            expect(computePageActions(saved, actions, 1)).toEqual({
                elements: [drawing("saved"), drawing("a")],
                generatedResources: [makeNote()],
                references: [],
            });
        });

        it("returns only the saved elements when everything is undone (so the deletion reaches the diff)", () => {
            expect(computePageActions(saved, actions, -1)).toEqual(saved);
        });

        it("does not mutate the saved elements", () => {
            computePageActions(saved, actions, 2);

            expect(saved.elements).toEqual([drawing("saved")]);
        });
    });

    describe("getAppliedIndex", () => {
        it("clamps the history index to the existing actions", () => {
            expect(getAppliedIndex(5, [drawAction("a")])).toBe(0);
            expect(getAppliedIndex(-3, [drawAction("a")])).toBe(-1);
            expect(getAppliedIndex(0, [])).toBe(-1);
        });
    });

    describe("getVocabularyChanges", () => {
        const actions = [vocabularyAction("climate"), drawAction("a"), vocabularyAction("carbon")];

        it("adds the terms of newly applied actions, in order", () => {
            const { toAdd, toRemove } = getVocabularyChanges(actions, -1, 2);

            expect(toAdd.map((term) => term.occurrence.text)).toEqual(["climate", "carbon"]);
            expect(toRemove).toEqual([]);
        });

        it("removes the terms of undone actions, latest first", () => {
            const { toAdd, toRemove } = getVocabularyChanges(actions, 2, -1);

            expect(toAdd).toEqual([]);
            expect(toRemove.map((term) => term.occurrence.text)).toEqual(["carbon", "climate"]);
        });

        it("does nothing when the index did not move", () => {
            expect(getVocabularyChanges(actions, 1, 1)).toEqual({ toAdd: [], toRemove: [] });
        });
    });

    describe("notes", () => {
        it("identifies a note by id and resolved colour, also for panel colours", () => {
            const panelColor = { kind: ColorKind.PANEL, value: "swatch-1", lastValue: "rgb(255, 0, 0)" } as const;
            const note = makeNote({ color: panelColor });

            expect(isSameNote(note, "note-1", { ...panelColor }, PANEL)).toBe(true);
            expect(isSameNote(note, "note-1", INLINE_YELLOW, PANEL)).toBe(false);
            expect(isSameNote(note, "other", panelColor, PANEL)).toBe(false);
        });

        it("finds the user action that created a note", () => {
            const actions = [drawAction("a"), noteAction()];

            expect(findNoteActionIndex(actions, INLINE_YELLOW, "note-1", null)).toBe(1);
            expect(findNoteActionIndex(actions, INLINE_YELLOW, "missing", null)).toBe(-1);
        });

        it("updates the text of a note created by a user action, without mutating the history", () => {
            const actions = [noteAction()];

            const next = setNoteTextInAction(actions, 0, "Edited");

            expect(next[0].resourceToGenerate?.element).toMatchObject({ id: "note-1", note: "Edited" });
            expect(actions[0].resourceToGenerate?.element).toMatchObject({ note: "Check the figures" });
        });

        it("updates the text of the matching saved note only", () => {
            const notes = [makeNote(), makeNote({ id: "note-2" })];

            const next = setNoteTextInResources(notes, INLINE_YELLOW, "note-2", "Edited", null);

            expect(next.map((note) => note.note)).toEqual(["Check the figures", "Edited"]);
            expect(next[0]).toBe(notes[0]);
        });
    });

    describe("findCreatedTermId (B21)", () => {
        const created = makeVocabularyTerm({ id: "climate change" });

        it("finds an unsaved term by its temporary id (source text)", () => {
            expect(findCreatedTermId([makeVocabularyTerm({ id: "climate change" })], created, "file-1")).toBe("climate change");
        });

        it("finds the term saved meanwhile by its occurrence (text, page, file) and returns its server id", () => {
            const savedTerm = makeVocabularyTerm({ id: "server-term-1" });

            expect(findCreatedTermId([makeVocabularyTerm({ id: "other", occurrence: { ...created.occurrence, text: "other" } }), savedTerm], created, "file-1"))
                .toBe("server-term-1");
        });

        it("does not match a term of another page or file", () => {
            const otherPage = makeVocabularyTerm({ id: "server-1", occurrence: { ...makeVocabularyTerm().occurrence, pageIndex: 3 } });
            const otherFile = makeVocabularyTerm({ id: "server-2", occurrence: { ...makeVocabularyTerm().occurrence, pdfFileId: "file-2" } });

            expect(findCreatedTermId([otherPage, otherFile], created, "file-1")).toBeNull();
        });

        it("returns the most recent saved match", () => {
            const older = makeVocabularyTerm({ id: "server-old" });
            const newer = makeVocabularyTerm({ id: "server-new" });

            expect(findCreatedTermId([older, newer], created, "file-1")).toBe("server-new");
        });
    });
});
