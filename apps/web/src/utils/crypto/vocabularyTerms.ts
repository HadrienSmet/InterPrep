import { SavedVocabularyTerm, VocabularyTerm } from "@repo/types";

import { safeJsonParse } from "../json";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptString, encryptString, EncryptedResource } from "./core";
import { decryptField, encryptField } from "./field";

/**
 * Bound mode (plan ciphertext-binding): occurrence texts are `enc:v2:` envelopes bound to
 * (termId, pdfFileId, pageIndex), translations and occurrence file paths are bound to their term / occurrence.
 */
export type VocabularyBindingOptions = {
	readonly bound: true;
};

/** Id the values of a term are bound to: an unsaved term (no id yet) is created server-side with its `clientId` as id */
export const getTermCipherId = (term: { readonly clientId?: string | null; readonly id?: string; }): string => (
	term.id ?? term.clientId ?? ""
);
/** File of an occurrence: saved terms carry it (`SavedVocabularyTerm`), "" otherwise (refused by the context builders) */
export const getOccurrencePdfFileId = (occurrence: object): string => (
	"pdfFileId" in occurrence ? String(occurrence.pdfFileId) : ""
);

const decryptBoundOccurrenceText = async (
	userKey: CryptoKey,
	termId: string,
	occurrence: SavedVocabularyTerm["occurrence"],
): Promise<string> => (
	decryptField(userKey, occurrence.text, CIPHER_CONTEXTS.occurrenceText(termId, occurrence.pdfFileId, occurrence.pageIndex))
);

export const decryptVocabularyTerms = async (
	userKey: CryptoKey,
	terms: Array<SavedVocabularyTerm>,
	options?: VocabularyBindingOptions,
): Promise<Array<SavedVocabularyTerm>> => {
	const output: Array<SavedVocabularyTerm> = [];

	for (const term of terms) {
		if (options?.bound) {
			const termId = getTermCipherId(term);
			const occurrence = { ...term.occurrence, text: await decryptBoundOccurrenceText(userKey, termId, term.occurrence) };
			const occurrences = term.occurrences
				? await Promise.all(term.occurrences.map(async (item) => ({ ...item, text: await decryptBoundOccurrenceText(userKey, termId, item) })))
				: undefined;

			output.push(occurrences ? { ...term, occurrence, occurrences } : { ...term, occurrence });
			continue;
		}

		/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
		const encrypted = safeJsonParse<EncryptedResource>(
			term.occurrence.text,
		);
		const decryptedText = await decryptString(userKey, encrypted);

		const decryptedTerm: SavedVocabularyTerm = {
			...term,
			occurrence: {
				...term.occurrence,
				text: decryptedText,
			},
		};

		// The GET routes also return every occurrence, each with its own encrypted text.
		if (term.occurrences) {
			const occurrences = [];
			for (const occurrence of term.occurrences) {
				const decryptedOccurrenceText = await decryptString(userKey, safeJsonParse<EncryptedResource>(occurrence.text));
				occurrences.push({ ...occurrence, text: decryptedOccurrenceText });
			}

			output.push({ ...decryptedTerm, occurrences });
			continue;
		}

		output.push(decryptedTerm);
	}

	return (output);
};
export type VocToPost = 
	& Omit<VocabularyTerm, "id">
	& { readonly id?: string };
export const encryptVocabularyTerms = async (
	userKey: CryptoKey,
	terms: Array<VocToPost>,
	options?: VocabularyBindingOptions,
) => {
	const output: Array<VocToPost> = [];
	for (const t of terms) {
		if (options?.bound) {
			const context = CIPHER_CONTEXTS.occurrenceText(getTermCipherId(t), getOccurrencePdfFileId(t.occurrence), t.occurrence.pageIndex);
			output.push({ ...t, occurrence: { ...t.occurrence, text: await encryptField(userKey, t.occurrence.text, context) } });
			continue;
		}

		/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
		const encryptedRef = await encryptString(userKey, t.occurrence.text);
		output.push({
			...t,
			occurrence: {
				...t.occurrence,
				text: JSON.stringify(encryptedRef),
			},
		});
	}

	return (output);
};
