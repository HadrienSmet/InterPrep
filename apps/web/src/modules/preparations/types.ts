import { FilesActionsStore, FolderStructure, SavedVocabularyTerm } from "@repo/types";

import { GroupedVocabulary } from "../vocabulary";

type PreparationBase = {
    readonly createdAt: string;
    readonly id: string;
    readonly title: string;
    readonly updatedAt: string;
};
export type PreparationOverview =
	& PreparationBase
	& {
		readonly _count: {
			readonly pdfFiles: number;
			readonly vocabularyTerms: number;
		};
	};

export type SavedPreparation =
    & PreparationBase
    & {
        readonly folders: Array<FolderStructure>;
        readonly foldersActions: FilesActionsStore;
        readonly vocabulary: Array<SavedVocabularyTerm>;
    };
/**
 * Live editing state of a preparation that differs from its saved snapshot: after the FIRST save of a new
 * preparation, the edits made while it was uploading are carried over to the editor opened on the saved preparation
 * (B25) instead of being reset to the snapshot. The next save diffs it against the snapshot and sends them.
 */
export type PreparationLiveState = {
    readonly folders: Array<FolderStructure>;
    readonly foldersActions: FilesActionsStore;
    readonly title: string;
    readonly vocabulary: Array<SavedVocabularyTerm>;
};
export type ClientPreparation = {
    readonly folders: Array<FolderStructure>;
    readonly id: string;
    readonly title: string;
    readonly vocabulary: Array<GroupedVocabulary>;
};
