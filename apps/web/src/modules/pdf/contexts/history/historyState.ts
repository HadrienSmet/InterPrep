import {
    ActionColor,
    FileAction,
    GENERATED_RESOURCES,
    HistoryAction,
    Note,
    SavedVocabularyTerm,
    VocabularyTerm,
} from "@repo/types";

import { handleActionColor } from "@/utils";

import type { ColorPanelType } from "@/modules/colorPanel";

import { getInterractiveReference } from "../../utils/elements/interractiveReferences";

/**
 * Pure logic of PdfHistoryProvider. The history of a page is:
 *  - `savedElements`: the page actions when the page was opened,
 *  - `userActions`: the actions made since, `historyIndex` pointing to the last applied one (-1 = none).
 * The page actions are always recomputed as savedElements + userActions[0..historyIndex].
 */

export const DEFAULT_HISTORY_INDEX = -1 as const;

export const EMPTY_PAGE_ELEMENTS: FileAction = {
    elements: [],
    generatedResources: [],
    references: [],
};

type HistoryState = {
    readonly historyIndex: number;
    readonly userActions: Array<HistoryAction>;
};
/** Adds an action after the current index, dropping the undone actions after it (like any undo/redo stack). */
export const appendHistoryAction = (userActions: Array<HistoryAction>, historyIndex: number, action: HistoryAction): HistoryState => {
    const copy = [...userActions];

    if (copy.length === 0) {
        copy.push(action);
    } else {
        copy.splice(historyIndex + 1, Infinity, action);
    }

    return ({ historyIndex: copy.length - 1, userActions: copy });
};

/** Copy of the saved actions of a page, or empty arrays when the page has none. */
export const getSavedPageElements = (fileActions: Record<number, FileAction>, pageIndex: number): FileAction => {
    if (!(pageIndex in fileActions)) {
        return ({ elements: [], generatedResources: [], references: [] });
    }

    const {
        elements = [],
        generatedResources = [],
        references = [],
    } = fileActions[pageIndex];

    return ({
        elements: [...elements],
        generatedResources: [...generatedResources],
        references: [...references],
    });
};

/** Index of the last applied user action, clamped to the existing actions. */
export const getAppliedIndex = (historyIndex: number, userActions: Array<HistoryAction>) => (
    Math.max(DEFAULT_HISTORY_INDEX, Math.min(historyIndex, userActions.length - 1))
);

/** Page actions = saved elements + every user action up to `appliedIndex` (included). */
export const computePageActions = (
    savedElements: FileAction,
    userActions: Array<HistoryAction>,
    appliedIndex: number,
): Required<FileAction> => {
    const elements = [...(savedElements.elements ?? [])];
    const references = [...(savedElements.references ?? [])];
    const notes = [...(savedElements.generatedResources ?? [])];

    for (let i = 0; i < appliedIndex + 1; i++) {
        const userAction = userActions[i];
        if (!userAction) break;

        elements.push(...userAction.elements);

        if (userAction.reference) {
            references.push(...getInterractiveReference(userAction.reference));
        }

        if (userAction.resourceToGenerate?.type === GENERATED_RESOURCES.NOTE) {
            notes.push(userAction.resourceToGenerate.element);
        }
    }

    return ({
        elements,
        generatedResources: notes,
        references,
    });
};

type VocabularyChanges = {
    /** Terms created by the actions applied since `previousIndex` (redo / new action) */
    readonly toAdd: Array<VocabularyTerm>;
    /** Terms created by the actions undone since `previousIndex` */
    readonly toRemove: Array<VocabularyTerm>;
};
/** Vocabulary side effects of moving in the history from `previousIndex` to `appliedIndex`. */
export const getVocabularyChanges = (
    userActions: Array<HistoryAction>,
    previousIndex: number,
    appliedIndex: number,
): VocabularyChanges => {
    const toAdd: Array<VocabularyTerm> = [];
    const toRemove: Array<VocabularyTerm> = [];

    if (appliedIndex > previousIndex) {
        for (let i = previousIndex + 1; i <= appliedIndex; i++) {
            const resource = userActions[i]?.resourceToGenerate;
            if (resource?.type === GENERATED_RESOURCES.VOCABULARY) {
                toAdd.push(resource.element);
            }
        }
    } else if (appliedIndex < previousIndex) {
        for (let i = previousIndex; i > appliedIndex; i--) {
            const resource = userActions[i]?.resourceToGenerate;
            if (resource?.type === GENERATED_RESOURCES.VOCABULARY) {
                toRemove.push(resource.element);
            }
        }
    }

    return ({ toAdd, toRemove });
};

/**
 * Id of the live term created by a history action, to remove it on undo (B21). A term not saved yet still has its
 * source text as id; once saved it has its server id, so it is found by its occurrence (text, page, file) instead.
 * When several saved terms match, the most recent one (last) is the one this action created.
 */
export const findCreatedTermId = (
    terms: Array<SavedVocabularyTerm>,
    createdTerm: VocabularyTerm,
    pdfFileId: string,
): string | null => {
    const { pageIndex, text } = createdTerm.occurrence;

    const unsavedTerm = terms.find((term) => term.id === text);
    if (unsavedTerm) return (unsavedTerm.id);

    const savedMatches = terms.filter((term) => (
        term.occurrence.text === text &&
        term.occurrence.pageIndex === pageIndex &&
        term.occurrence.pdfFileId === pdfFileId
    ));

    return (savedMatches.length > 0 ? savedMatches[savedMatches.length - 1].id : null);
};

/** Same note: same id and same resolved colour (a panel colour and its inline value are the same colour). */
export const isSameNote = (note: Note, id: string, color: ActionColor, colorPanel: ColorPanelType | null) => (
    note.id === id &&
    JSON.stringify(handleActionColor(note.color, colorPanel)) === JSON.stringify(handleActionColor(color, colorPanel))
);

/** Index of the (not yet saved) user action that created the note, or -1. */
export const findNoteActionIndex = (
    userActions: Array<HistoryAction>,
    color: ActionColor,
    id: string,
    colorPanel: ColorPanelType | null,
) => (
    userActions.findIndex((action) => (
        action.resourceToGenerate?.type === GENERATED_RESOURCES.NOTE &&
        isSameNote(action.resourceToGenerate.element, id, color, colorPanel)
    ))
);

/** Returns a copy of `userActions` where the note created by the action at `actionIndex` has the new text. */
export const setNoteTextInAction = (userActions: Array<HistoryAction>, actionIndex: number, text: string): Array<HistoryAction> => {
    const copy = [...userActions];
    const currentAction = copy[actionIndex];

    copy.splice(actionIndex, 1, {
        ...currentAction,
        resourceToGenerate: {
            type: GENERATED_RESOURCES.NOTE,
            element: {
                ...(currentAction.resourceToGenerate!.element as Note),
                note: text,
            },
        },
    });

    return (copy);
};

/** Returns the notes with the new text on the matching note. */
export const setNoteTextInResources = (
    resources: Array<Note>,
    color: ActionColor,
    id: string,
    text: string,
    colorPanel: ColorPanelType | null,
): Array<Note> => (
    resources.map((resource) => (isSameNote(resource, id, color, colorPanel) ? { ...resource, note: text } : resource))
);
