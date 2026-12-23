import { SavedVocabularyTerm } from "@repo/types";

import { CIPHER_CONTEXTS, CipherContext } from "./cipherContext";
import { decryptField, decryptFieldOrPlaceholder, decryptFieldsRecord, encryptField } from "./field";
import { restoreUnreadableField, UNREADABLE_FIELD_KEYS } from "./unreadableFields";
import {
	decryptVocabularyTerms,
	getOccurrencePdfFileId,
	getTermCipherId,
	VocToPost,
} from "./vocabularyTerms";

/**
 * Encrypts one term for the API. S8 (D14): a value still showing the placeholder is sent back as its original raw
 * value, never encrypted (a tampered non-v2 value is then refused by the server instead of being re-encrypted as if
 * the user had typed it).
 */
const encryptTermForApi = async <T extends VocToPost>(userKey: CryptoKey, term: T): Promise<T> => {
	const termId = getTermCipherId(term);
	const { pageIndex } = term.occurrence;
	const pdfFileId = getOccurrencePdfFileId(term.occurrence);
	const encryptOrRestore = async (fieldKey: string, value: string, context: CipherContext): Promise<string> => {
		// Only saved terms (with an id) can hold values that came unreadable from the API
		const restored = term.id ? restoreUnreadableField(fieldKey, value) : value;

		return (restored !== value ? restored : encryptField(userKey, value, context));
	};

	const translations: Record<string, string> = {};
	for (const [locale, value] of Object.entries(term.translations)) {
		translations[locale] = typeof value === "string"
			? await encryptOrRestore(UNREADABLE_FIELD_KEYS.translation(termId, locale), value, CIPHER_CONTEXTS.translation(termId, locale))
			: value;
	}

	return ({
		...term,
		occurrence: {
			...term.occurrence,
			filePath: await encryptOrRestore(
				UNREADABLE_FIELD_KEYS.occurrenceFilePath(termId, pdfFileId, pageIndex),
				term.occurrence.filePath,
				CIPHER_CONTEXTS.occurrenceFilePath(termId, pdfFileId, pageIndex),
			),
			text: await encryptOrRestore(
				UNREADABLE_FIELD_KEYS.occurrenceText(termId, pdfFileId, pageIndex),
				term.occurrence.text,
				CIPHER_CONTEXTS.occurrenceText(termId, pdfFileId, pageIndex),
			),
		},
		translations,
	});
};

/**
 * Encrypts every user-content field of terms before sending them to the API: occurrence text, occurrence filePath and
 * translations values, each an `enc:v2:` envelope bound to its term / occurrence (unsaved term: its `clientId`).
 * Locale keys, colour, page index, language and file id stay in clear (see docs/security-and-encryption.md).
 * Unreadable values that still show the placeholder are sent back unchanged (S8).
 */
export const encryptVocabularyTermsForApi = async <T extends VocToPost>(
	userKey: CryptoKey,
	terms: Array<T>,
): Promise<Array<T>> => {
	const output: Array<T> = [];
	for (const term of terms) {
		output.push(await encryptTermForApi(userKey, term));
	}

	return (output);
};

/** Decrypts terms returned by the API; any value that is not a v2 envelope of its own location throws. */
export const decryptVocabularyTermsFromApi = async (
	userKey: CryptoKey,
	terms: Array<SavedVocabularyTerm>,
): Promise<Array<SavedVocabularyTerm>> => {
	const withDecryptedText = await decryptVocabularyTerms(userKey, terms);
	const output: Array<SavedVocabularyTerm> = [];

	for (const term of withDecryptedText) {
		const termId = getTermCipherId(term);
		const decryptFilePath = async (item: SavedOccurrence) => (
			decryptField(userKey, item.filePath, CIPHER_CONTEXTS.occurrenceFilePath(termId, item.pdfFileId, item.pageIndex))
		);
		const occurrence = { ...term.occurrence, filePath: await decryptFilePath(term.occurrence) };
		const translations = await decryptFieldsRecord(userKey, term.translations, (locale) => CIPHER_CONTEXTS.translation(termId, locale));

		if (term.occurrences) {
			const occurrences = [];
			for (const item of term.occurrences) {
				occurrences.push({ ...item, filePath: await decryptFilePath(item) });
			}

			output.push({ ...term, occurrence, occurrences, translations });
			continue;
		}

		output.push({ ...term, occurrence, translations });
	}

	return (output);
};

type SavedOccurrence = SavedVocabularyTerm["occurrence"];
/** Occurrence given to a term returned without any (its files were deleted): it keeps the term displayable */
const EMPTY_OCCURRENCE: SavedOccurrence = { filePath: "", language: "", pageIndex: 0, pdfFileId: "", text: "" };

const decryptOccurrenceSafely = async (
	userKey: CryptoKey,
	termId: string,
	occurrence: SavedOccurrence,
	placeholder: string,
): Promise<SavedOccurrence> => {
	const { pageIndex, pdfFileId } = occurrence;
	// Keys and contexts are built lazily: an invalid component (non-UUID id from the API) gives the placeholder too
	const text = await decryptFieldOrPlaceholder(
		userKey,
		occurrence.text,
		placeholder,
		() => UNREADABLE_FIELD_KEYS.occurrenceText(termId, pdfFileId, pageIndex),
		() => CIPHER_CONTEXTS.occurrenceText(termId, pdfFileId, pageIndex),
	);
	const filePath = await decryptFieldOrPlaceholder(
		userKey,
		occurrence.filePath,
		placeholder,
		() => UNREADABLE_FIELD_KEYS.occurrenceFilePath(termId, pdfFileId, pageIndex),
		() => CIPHER_CONTEXTS.occurrenceFilePath(termId, pdfFileId, pageIndex),
	);

	return ({ ...occurrence, filePath: filePath.value, text: text.value });
};

/**
 * Same as `decryptVocabularyTermsFromApi`, but per item tolerant (A11): a value that cannot be decrypted (not a v2
 * envelope of its own location) becomes `placeholder` (and is logged) instead of making the whole list fail; a term
 * without occurrence gets an empty one.
 * Unreadable values are remembered (S8) so saving the term sends them back unchanged.
 */
export const decryptVocabularyTermsFromApiSafely = async (
	userKey: CryptoKey,
	terms: Array<SavedVocabularyTerm>,
	placeholder: string,
): Promise<Array<SavedVocabularyTerm>> => {
	const output: Array<SavedVocabularyTerm> = [];

	for (const term of terms) {
		const occurrence = term.occurrence
			? await decryptOccurrenceSafely(userKey, term.id, term.occurrence, placeholder)
			: EMPTY_OCCURRENCE;
		const translations: Record<string, string> = {};
		for (const [locale, value] of Object.entries(term.translations ?? {})) {
			translations[locale] = typeof value === "string"
				? (await decryptFieldOrPlaceholder(
					userKey,
					value,
					placeholder,
					() => UNREADABLE_FIELD_KEYS.translation(term.id, locale),
					() => CIPHER_CONTEXTS.translation(term.id, locale),
				)).value
				: value;
		}

		if (term.occurrences) {
			const occurrences = [];
			for (const item of term.occurrences) {
				occurrences.push(await decryptOccurrenceSafely(userKey, term.id, item, placeholder));
			}

			output.push({ ...term, occurrence, occurrences, translations });
			continue;
		}

		output.push({ ...term, occurrence, translations });
	}

	return (output);
};
