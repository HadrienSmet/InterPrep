import { SavedVocabularyTerm, VocabularyTerm } from "@repo/types";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptField, encryptField } from "./field";

/**
 * Occurrence texts are `enc:v2:` envelopes bound to (termId, pdfFileId, pageIndex); translations and occurrence file
 * paths are bound to their term / occurrence (vocabularyFields.ts).
 */

/** Id the values of a term are bound to: an unsaved term (no id yet) is created server-side with its `clientId` as id */
export const getTermCipherId = (term: { readonly clientId?: string | null; readonly id?: string; }): string => (
	term.id ?? term.clientId ?? ""
);
/** File of an occurrence: saved terms carry it (`SavedVocabularyTerm`), "" otherwise (refused by the context builders) */
export const getOccurrencePdfFileId = (occurrence: object): string => (
	"pdfFileId" in occurrence ? String(occurrence.pdfFileId) : ""
);

const decryptOccurrenceText = async (
	userKey: CryptoKey,
	termId: string,
	occurrence: SavedVocabularyTerm["occurrence"],
): Promise<string> => (
	decryptField(userKey, occurrence.text, CIPHER_CONTEXTS.occurrenceText(termId, occurrence.pdfFileId, occurrence.pageIndex))
);

export const decryptVocabularyTerms = async (
	userKey: CryptoKey,
	terms: Array<SavedVocabularyTerm>,
): Promise<Array<SavedVocabularyTerm>> => {
	const output: Array<SavedVocabularyTerm> = [];

	for (const term of terms) {
		const termId = getTermCipherId(term);
		const occurrence = { ...term.occurrence, text: await decryptOccurrenceText(userKey, termId, term.occurrence) };
		// The GET routes also return every occurrence, each with its own encrypted text.
		const occurrences = term.occurrences
			? await Promise.all(term.occurrences.map(async (item) => ({ ...item, text: await decryptOccurrenceText(userKey, termId, item) })))
			: undefined;

		output.push(occurrences ? { ...term, occurrence, occurrences } : { ...term, occurrence });
	}

	return (output);
};
export type VocToPost = 
	& Omit<VocabularyTerm, "id">
	& { readonly id?: string };
export const encryptVocabularyTerms = async (
	userKey: CryptoKey,
	terms: Array<VocToPost>,
) => {
	const output: Array<VocToPost> = [];
	for (const t of terms) {
		const context = CIPHER_CONTEXTS.occurrenceText(getTermCipherId(t), getOccurrencePdfFileId(t.occurrence), t.occurrence.pageIndex);
		output.push({ ...t, occurrence: { ...t.occurrence, text: await encryptField(userKey, t.occurrence.text, context) } });
	}

	return (output);
};
