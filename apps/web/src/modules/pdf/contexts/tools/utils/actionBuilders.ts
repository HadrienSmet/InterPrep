import {
    DRAWING_TYPES,
    FILE_TOOLS,
    GENERATED_RESOURCES,
    REFERENCE_TYPES,

    ActionColor,
    ActionElementBase,
    ElementAction,
    FileTool,
    GenerateResourceHistoryAction,
    HistoryAction,
    Note,
    RgbColor,
    SerializableRect,
    VocabularyTerm,
} from "@repo/types";

import { getRgbColor, getRgbFromString, handleActionColor } from "@/utils";

import type { ColorPanelType } from "@/modules/colorPanel";

/** Pure builders of the history actions created by PdfToolsProvider (no DOM access). */

export const TOOL_KINDS = {
    /** Applied directly on the selection (highlight, underline) */
    SELECTION: "selection",
    /** Create a resource (note, vocabulary term) with a reference and a label */
    INTERACTIVE: "interactive",
} as const;
type ToolKind = typeof TOOL_KINDS[keyof typeof TOOL_KINDS];
export const getToolKind = (tool: FileTool | null): ToolKind | null => {
    if (tool === FILE_TOOLS.HIGHLIGHT || tool === FILE_TOOLS.UNDERLINE) return (TOOL_KINDS.SELECTION);
    if (tool === FILE_TOOLS.NOTE || tool === FILE_TOOLS.VOCABULARY) return (TOOL_KINDS.INTERACTIVE);

    return (null);
};

export const getNoteId = (color: string, index: number | string) => (
    `${Object.values(getRgbFromString(color)).join("-")}-${index}`
);

/** Label of the next note of a colour on a page: "1", "2"… (notes are grouped by resolved colour). */
export const getNextNoteLabel = (pageNotes: Array<Note>, toolColor: RgbColor, colorPanel: ColorPanelType | null): string => {
    const toolRgb = getRgbColor(toolColor);
    const sameColorCount = pageNotes.filter((note) => getRgbColor(handleActionColor(note.color, colorPanel)) === toolRgb).length;

    return (sameColorCount > 0 ? `${sameColorCount + 1}` : "1");
};

type RectActionParams =
    & ActionElementBase
    & {
        readonly rectsArray: Array<SerializableRect>;
        readonly tool: FileTool;
    };
/** Highlight / underline of a selection. */
export const buildSelectionAction = (params: RectActionParams): HistoryAction => ({
    elements: [{ type: DRAWING_TYPES.RECT, element: params }],
});

type NoteParams = {
    readonly color: ActionColor;
    readonly filePath: string;
    readonly id: string;
    readonly pageIndex: number;
    readonly text: string;
    /** Position of the note, relative to the page top */
    readonly y: number;
};
export const buildNote = ({ color, filePath, id, pageIndex, text, y }: NoteParams): Note => {
    // pageIndex is not part of the Note type but has always been stored with the note occurrence: kept as is.
    const occurrence = {
        filePath,
        pageIndex,
        text,
    };

    return ({
        color,
        note: "",
        id,
        occurrence,
        y,
    });
};

type VocabularyTermParams = {
    readonly color: ActionColor;
    readonly filePath: string;
    readonly language: string;
    readonly pageIndex: number;
    readonly text: string;
};
export const getVocabularyElementId = (text: string) => text.split(" ").join("-");
export const buildVocabularyTerm = ({ color, filePath, language, pageIndex, text }: VocabularyTermParams): VocabularyTerm => ({
    color,
    id: getVocabularyElementId(text),
    occurrence: {
        filePath,
        language,
        pageIndex,
        text,
    },
    translations: {},
});

type InteractiveActionParams =
    & RectActionParams
    & {
        /** Note or vocabulary term created by the action */
        readonly resource: GenerateResourceHistoryAction;
        /** Label drawn after the selection ("1", "2"… for notes, "*" for vocabulary) */
        readonly label: string;
    };
/** Note / vocabulary action: a rect on the selection, a label, a hover reference and the generated resource. */
export const buildInteractiveAction = ({ label, rectsArray, resource, tool, ...base }: InteractiveActionParams): HistoryAction => {
    const elementAction: ElementAction = {
        type: DRAWING_TYPES.RECT,
        element: {
            ...base,
            rectsArray,
            tool,
        },
    };
    const textAction: ElementAction = {
        type: DRAWING_TYPES.TEXT,
        element: {
            ...base,
            rect: rectsArray[rectsArray.length - 1],
            text: label,
        },
    };
    const referenceElement = {
        ...base,
        id: resource.element.id,
        rectsArray,
    };

    return ({
        elements: [elementAction, textAction],
        reference: resource.type === GENERATED_RESOURCES.NOTE
            ? { type: REFERENCE_TYPES.NOTE, element: referenceElement }
            : { type: REFERENCE_TYPES.VOCABULARY, element: referenceElement },
        resourceToGenerate: resource,
    });
};
