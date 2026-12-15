import { describe, expect, it } from "vitest";

import { ColorKind, DRAWING_TYPES, FILE_TOOLS, GENERATED_RESOURCES, REFERENCE_TYPES, SerializableRect } from "@repo/types";

import { INLINE_YELLOW, makeNote } from "@/test/fixtures";

import {
    buildInteractiveAction,
    buildNote,
    buildSelectionAction,
    buildVocabularyTerm,
    getNextNoteLabel,
    getNoteId,
    getToolKind,
    getVocabularyElementId,
    TOOL_KINDS,
} from "./actionBuilders";

const rect = (top: number): SerializableRect => ({ bottom: top + 10, height: 10, left: 0, right: 50, top, width: 50, x: 0, y: top });
const BASE = {
    color: INLINE_YELLOW,
    file: new File(["%PDF"], "speech.pdf"),
    pageDimensions: rect(0),
    pageIndex: 2,
};

describe("actionBuilders", () => {
    it.each([
        [FILE_TOOLS.HIGHLIGHT, TOOL_KINDS.SELECTION],
        [FILE_TOOLS.UNDERLINE, TOOL_KINDS.SELECTION],
        [FILE_TOOLS.NOTE, TOOL_KINDS.INTERACTIVE],
        [FILE_TOOLS.VOCABULARY, TOOL_KINDS.INTERACTIVE],
        [FILE_TOOLS.BRUSH, null],
        [null, null],
    ])("classifies the %s tool as %s", (tool, kind) => {
        expect(getToolKind(tool)).toBe(kind);
    });

    it("builds note ids from the rgb colour and the label", () => {
        expect(getNoteId("rgb(255, 230, 0)", "2")).toBe("255-230-0-2");
    });

    describe("getNextNoteLabel", () => {
        it("numbers notes per resolved colour", () => {
            const notes = [makeNote(), makeNote({ id: "n2" }), makeNote({ color: { kind: ColorKind.INLINE, value: { r: 0, g: 0, b: 1 } } })];

            expect(getNextNoteLabel(notes, INLINE_YELLOW.value as { r: number; g: number; b: number }, null)).toBe("3");
            expect(getNextNoteLabel([], { r: 0, g: 0, b: 1 }, null)).toBe("1");
        });
    });

    it("builds a highlight / underline action on the selection", () => {
        const action = buildSelectionAction({ ...BASE, rectsArray: [rect(10)], tool: FILE_TOOLS.HIGHLIGHT });

        expect(action).toEqual({
            elements: [{ type: DRAWING_TYPES.RECT, element: { ...BASE, rectsArray: [rect(10)], tool: FILE_TOOLS.HIGHLIGHT } }],
        });
    });

    it("builds a note with an empty text and its occurrence (pageIndex kept as before)", () => {
        expect(buildNote({ color: INLINE_YELLOW, filePath: "Root/speech.pdf", id: "n-1", pageIndex: 2, text: "42%", y: 30 })).toEqual({
            color: INLINE_YELLOW,
            id: "n-1",
            note: "",
            occurrence: { filePath: "Root/speech.pdf", pageIndex: 2, text: "42%" },
            y: 30,
        });
    });

    it("builds a vocabulary term whose element id is the text with dashes", () => {
        const term = buildVocabularyTerm({ color: INLINE_YELLOW, filePath: "Root/speech.pdf", language: "en", pageIndex: 2, text: "climate change" });

        expect(getVocabularyElementId("climate change")).toBe("climate-change");
        expect(term).toEqual({
            color: INLINE_YELLOW,
            id: "climate-change",
            occurrence: { filePath: "Root/speech.pdf", language: "en", pageIndex: 2, text: "climate change" },
            translations: {},
        });
    });

    describe("buildInteractiveAction", () => {
        const rectsArray = [rect(10), rect(30)];

        it("draws the selection, a label after its last rect, a hover reference and the generated note", () => {
            const note = makeNote({ id: "n-1" });

            const action = buildInteractiveAction({
                ...BASE,
                label: "1",
                rectsArray,
                resource: { element: note, type: GENERATED_RESOURCES.NOTE },
                tool: FILE_TOOLS.NOTE,
            });

            expect(action).toEqual({
                elements: [
                    { type: DRAWING_TYPES.RECT, element: { ...BASE, rectsArray, tool: FILE_TOOLS.NOTE } },
                    { type: DRAWING_TYPES.TEXT, element: { ...BASE, rect: rect(30), text: "1" } },
                ],
                reference: { type: REFERENCE_TYPES.NOTE, element: { ...BASE, id: "n-1", rectsArray } },
                resourceToGenerate: { element: note, type: GENERATED_RESOURCES.NOTE },
            });
        });

        it("uses a vocabulary reference for a vocabulary term", () => {
            const term = buildVocabularyTerm({ color: INLINE_YELLOW, filePath: "f", language: "en", pageIndex: 2, text: "carbon tax" });

            const action = buildInteractiveAction({
                ...BASE,
                label: "*",
                rectsArray,
                resource: { element: term, type: GENERATED_RESOURCES.VOCABULARY },
                tool: FILE_TOOLS.VOCABULARY,
            });

            expect(action.reference).toEqual({ type: REFERENCE_TYPES.VOCABULARY, element: { ...BASE, id: "carbon-tax", rectsArray } });
        });
    });
});
