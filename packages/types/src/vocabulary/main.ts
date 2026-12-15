import { ActionColor } from "../colors";

/**
 * In API payloads `text` is `JSON.stringify({iv, payload})` and `filePath` an `enc:v1:` envelope (or legacy plaintext);
 * in the client state both are decrypted. See docs/security-and-encryption.md.
 */
export type VocabularyOccurence = {
    readonly filePath: string;
	readonly language: string;
    readonly pageIndex: number;
    readonly text: string;
};
export type VocabularyTerm = {
    /**
     * Random id given by the client to a new term (sent with it, stored and returned by the API): a retried creation
     * reuses the term instead of duplicating it, and the client finds the server id of the terms it created.
     */
    readonly clientId?: string | null;
    readonly color: ActionColor;
    readonly id: string;
    readonly occurrence: VocabularyOccurence;
	/** locale → text. In API payloads each value is an `enc:v1:` envelope (or legacy plaintext / ""), keys stay in clear */
	readonly translations: Record<string, string>;
};
type SavedVocabularyOccurrence =
    & VocabularyOccurence
    & { readonly pdfFileId: string; }
export type SavedVocabularyTerm =
    & Omit<VocabularyTerm, "occurrence">
    & {
        /** First (oldest) occurrence, kept for backward compatibility */
        readonly occurrence: SavedVocabularyOccurrence;
        /** Every occurrence of the term, oldest first. Returned by the vocabulary GET routes, never sent back */
        readonly occurrences?: Array<SavedVocabularyOccurrence>;
    };
