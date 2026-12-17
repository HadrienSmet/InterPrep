import { SavedVocabularyTerm } from "@repo/types";

import { CallOutput } from "@/utils";

/** Compare-and-swap of one string column (server: POST /encryption-migration/batch) */
export type EncryptedStringSwap = {
	readonly from: string;
	readonly to: string;
};
export type TranslationsSwap = {
	readonly from: Record<string, string>;
	readonly to: Record<string, string>;
};
export type MigrationBatch = {
	/** S7 */
	readonly colorPanels?: Array<{
		readonly id: string;
		readonly name: EncryptedStringSwap;
	}>;
	/** S7 (colour values stay in clear) */
	readonly colorSwatches?: Array<{
		readonly id: string;
		readonly name: EncryptedStringSwap;
	}>;
	readonly occurrences?: Array<{
		readonly filePath: EncryptedStringSwap;
		readonly pageIndex: number;
		readonly pdfFileId: string;
		readonly termId: string;
	}>;
	readonly pdfFiles?: Array<{
		readonly filePath?: EncryptedStringSwap;
		readonly id: string;
		readonly name?: EncryptedStringSwap;
	}>;
	readonly preparations?: Array<{
		readonly id: string;
		readonly title: EncryptedStringSwap;
	}>;
	readonly terms?: Array<{
		readonly id: string;
		readonly translations: TranslationsSwap;
	}>;
	readonly workspaces?: Array<{
		readonly id: string;
		readonly name: EncryptedStringSwap;
	}>;
};
export type MigrationBatchResult = {
	readonly skipped: number;
	readonly updated: number;
};

/** Read access to the user's data (existing, ownership-checked GET routes) and the migration write route */
export type MigrationSource = {
	/** Colour panels of the user with their swatches (S7). Optional: sources without it skip colour names */
	readonly listColorPanels?: () => Promise<CallOutput<Array<{
		readonly colors: Array<{ readonly id: string; readonly name: string; }>;
		readonly id: string;
		readonly name: string;
	}>>>;
	readonly listFiles: (preparationId: string) => Promise<CallOutput<Array<{ readonly filePath: string; readonly id: string; readonly name: string; }>>>;
	readonly listPreparations: (workspaceId: string) => Promise<CallOutput<Array<{ readonly id: string; readonly title: string; }>>>;
	readonly listWorkspaceTerms: (workspaceId: string) => Promise<CallOutput<Array<SavedVocabularyTerm>>>;
	readonly listWorkspaces: () => Promise<CallOutput<Array<{ readonly id: string; readonly name: string; }>>>;
	readonly submitBatch: (batch: MigrationBatch) => Promise<CallOutput<MigrationBatchResult>>;
};

export type MigrationProgress = {
	/** Items sent so far (updated, skipped or failed) */
	readonly done: number;
	/** Legacy plaintext items found */
	readonly total: number;
};
export type MigrationReport = {
	/** Items whose request failed or that could not be prepared: they stay in clear until the next run */
	readonly failed: number;
	/** Some data could not be listed: the next run will look again */
	readonly isIncomplete: boolean;
	/** Rows not written because their value changed meanwhile (other tab, edit) or already migrated */
	readonly skipped: number;
	readonly total: number;
	readonly updated: number;
};
