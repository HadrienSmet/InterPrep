import { FilesActionsStore, FolderStructure, SavedVocabularyTerm } from "@repo/types";

import { Delta, diffFolderStructures, isPdfMetadata } from "@/modules/folders";
import { diffVocabulary } from "@/modules/vocabulary";

import { SavedPreparation } from "../types";

export type UpdatedPreparation = {
    readonly folders: Array<FolderStructure>;
    readonly foldersActions: FilesActionsStore;
    readonly title: string;
    readonly vocabularyTerms: Array<SavedVocabularyTerm>;
};
export type PreparationPatch = {
    files?: Partial<Delta>;
    title?: string;
    /** Terms to create or update */
    voc?: Array<SavedVocabularyTerm>;
    /** Ids of the terms to detach from the preparation */
    vocToRemove?: Array<string>;
};

/** A term not saved yet: no id, or its source text as temporary client id (VocabularyProvider.addToVocabulary) */
export const isUnsavedTerm = (term: SavedVocabularyTerm) => (!term.id || term.id === term.occurrence.text);

/** Ids of every file of the structures */
export const collectFileIds = (folders: Array<FolderStructure>): Set<string> => {
    const ids = new Set<string>();
    const walk = (structure: FolderStructure) => {
        for (const value of Object.values(structure)) {
            if (isPdfMetadata(value)) {
                ids.add(value.id);
            } else {
                walk(value);
            }
        }
    };
    folders.forEach(walk);

    return (ids);
};

type DiffPreparationsParams = {
    readonly savedPreparation: SavedPreparation;
    readonly updatedPreparation: UpdatedPreparation;
};
export const diffPreparations = ({ savedPreparation, updatedPreparation }: DiffPreparationsParams) => {
    const patch: PreparationPatch = {};

    if (savedPreparation.title !== updatedPreparation.title) {
        patch.title = updatedPreparation.title;
    }

    const foldersDiff = diffFolderStructures({
        before: { actions: savedPreparation.foldersActions, folders: savedPreparation.folders },
        after: { actions: updatedPreparation.foldersActions, folders: updatedPreparation.folders },
    });
    patch.files = foldersDiff;

    // Terms of a deleted file leave the preparation with it (saved ones are detached, unsaved ones never sent):
    // sending them would point the server to a file that does not exist anymore
    const removedFileIds = new Set(foldersDiff.removedFileIds);
    const currentFileIds = collectFileIds(updatedPreparation.folders);
    const vocabularyTerms = updatedPreparation.vocabularyTerms.filter(term => {
        const pdfFileId = term.occurrence.pdfFileId;
        if (removedFileIds.has(pdfFileId)) return (false);

        return (!isUnsavedTerm(term) || !pdfFileId || currentFileIds.has(pdfFileId));
    });

    const vocDiffs = diffVocabulary(savedPreparation.vocabulary, vocabularyTerms);
    if (vocDiffs.toAddOrUpdate.length > 0) {
        patch.voc = vocDiffs.toAddOrUpdate;
    }
    if (vocDiffs.toRemove.length > 0) {
        patch.vocToRemove = vocDiffs.toRemove.map(({ termId }) => termId);
    }

    return (patch);
};
