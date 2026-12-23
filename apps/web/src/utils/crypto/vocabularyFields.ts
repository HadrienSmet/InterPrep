import { SavedVocabularyTerm } from "@repo/types";

import { safeJsonParse } from "../json";

import { CIPHER_CONTEXTS, CipherContext } from "./cipherContext";
import { decryptString, EncryptedResource } from "./core";
import { decryptField, decryptFieldOrPlaceholder, decryptFieldsRecord, encryptField, encryptFieldsRecord } from "./field";
import { DecryptedField, rememberUnreadableField, restoreUnreadableField, UNREADABLE_FIELD_KEYS } from "./unreadableFields";
import {
	decryptVocabularyTerms,
	encryptVocabularyTerms,
	getOccurrencePdfFileId,
	getTermCipherId,
	VocabularyBindingOptions,
	VocToPost,
} from "./vocabularyTerms";

/**
 * S8: values of a saved term that could not be decrypted (placeholder still shown) are replaced by their original
 * ciphertext, so re-sending the term never overwrites them with the encrypted placeholder.
 * Returns the term to encrypt and the original occurrence text when it must be sent back as is.
 */
const restoreUnreadableTermFields = <T extends VocToPost>(term: T): { readonly rawText?: string; readonly term: T; } => {
	if (!term.id) {
		return ({ term });
	}

	const termId = term.id;
	const { pageIndex } = term.occurrence;
	// Saved terms carry the file of their occurrence (`SavedVocabularyTerm`)
	const pdfFileId = "pdfFileId" in term.occurrence ? String(term.occurrence.pdfFileId) : "";
	const translations: Record<string, string> = {};
	for (const [locale, value] of Object.entries(term.translations)) {
		translations[locale] = typeof value === "string"
			? restoreUnreadableField(UNREADABLE_FIELD_KEYS.translation(termId, locale), value)
			: value;
	}
	const textKey = UNREADABLE_FIELD_KEYS.occurrenceText(termId, pdfFileId, pageIndex);
	const restoredText = restoreUnreadableField(textKey, term.occurrence.text);

	return ({
		rawText: restoredText !== term.occurrence.text ? restoredText : undefined,
		term: {
			...term,
			occurrence: {
				...term.occurrence,
				filePath: restoreUnreadableField(UNREADABLE_FIELD_KEYS.occurrenceFilePath(termId, pdfFileId, pageIndex), term.occurrence.filePath),
			},
			translations,
		},
	});
};

/**
 * Bound mode of `encryptVocabularyTermsForApi`. S8 (D14): a value still showing the placeholder is sent back as its
 * original raw value, never encrypted (a tampered non-v2 value is then refused by the server instead of being
 * re-encrypted as if the user had typed it).
 */
const encryptBoundTermForApi = async <T extends VocToPost>(userKey: CryptoKey, term: T): Promise<T> => {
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
 * Encrypts every user-content field of terms before sending them to the API:
 * occurrence text (`{iv, payload}` JSON, unchanged format) + translations values and occurrence filePath (field envelopes).
 * Locale keys, colour, page index, language and file id stay in clear (see docs/security-and-encryption.md).
 * Unreadable values that still show the placeholder are sent back unchanged (S8).
 * With `options.bound`: every value is an `enc:v2:` envelope bound to its term / occurrence (unsaved term: its `clientId`).
 */
export const encryptVocabularyTermsForApi = async <T extends VocToPost>(
	userKey: CryptoKey,
	terms: Array<T>,
	options?: VocabularyBindingOptions,
): Promise<Array<T>> => {
	if (options?.bound) {
		const output: Array<T> = [];
		for (const term of terms) {
			output.push(await encryptBoundTermForApi(userKey, term));
		}

		return (output);
	}

	/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
	const restored = terms.map(restoreUnreadableTermFields);
	const withEncryptedText = await encryptVocabularyTerms(userKey, restored.map(({ term }) => term)) as Array<T>;
	const output: Array<T> = [];

	for (const [index, term] of withEncryptedText.entries()) {
		const rawText = restored[index].rawText;
		output.push({
			...term,
			occurrence: {
				...term.occurrence,
				filePath: await encryptField(userKey, term.occurrence.filePath),
				...(rawText !== undefined ? { text: rawText } : {}),
			},
			translations: await encryptFieldsRecord(userKey, term.translations),
		});
	}

	return (output);
};

/** Decrypts terms returned by the API; legacy plaintext translations / file paths (not migrated yet) are accepted. */
export const decryptVocabularyTermsFromApi = async (
	userKey: CryptoKey,
	terms: Array<SavedVocabularyTerm>,
	options?: VocabularyBindingOptions,
): Promise<Array<SavedVocabularyTerm>> => {
	const withDecryptedText = await decryptVocabularyTerms(userKey, terms, options);
	const output: Array<SavedVocabularyTerm> = [];

	for (const term of withDecryptedText) {
		const termId = getTermCipherId(term);
		/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
		const filePathContext = (item: SavedOccurrence) => (
			options?.bound ? CIPHER_CONTEXTS.occurrenceFilePath(termId, item.pdfFileId, item.pageIndex) : undefined
		);
		const occurrence = { ...term.occurrence, filePath: await decryptField(userKey, term.occurrence.filePath, filePathContext(term.occurrence)) };
		const translations = await decryptFieldsRecord(
			userKey,
			term.translations,
			options?.bound ? (locale) => CIPHER_CONTEXTS.translation(termId, locale) : undefined,
		);

		if (term.occurrences) {
			const occurrences = [];
			for (const item of term.occurrences) {
				occurrences.push({ ...item, filePath: await decryptField(userKey, item.filePath, filePathContext(item)) });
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

const decryptOccurrenceText = async (userKey: CryptoKey, text: string, placeholder: string): Promise<DecryptedField> => {
	try {
		return ({ raw: text, unreadable: false, value: await decryptString(userKey, safeJsonParse<EncryptedResource>(text)) });
	} catch (error) {
		console.error("A vocabulary occurrence could not be decrypted: a placeholder is displayed instead.\nError: ", error);

		return ({ raw: text, unreadable: true, value: placeholder });
	}
};
const decryptOccurrenceSafely = async (
	userKey: CryptoKey,
	termId: string,
	occurrence: SavedOccurrence,
	placeholder: string,
	options?: VocabularyBindingOptions,
): Promise<SavedOccurrence> => {
	const { pageIndex, pdfFileId } = occurrence;
	if (options?.bound) {
		// Contexts are built lazily: an invalid component (non-UUID id from the API) gives the placeholder too
		const boundText = await decryptFieldOrPlaceholder(
			userKey,
			occurrence.text,
			placeholder,
			UNREADABLE_FIELD_KEYS.occurrenceText(termId, pdfFileId, pageIndex),
			() => CIPHER_CONTEXTS.occurrenceText(termId, pdfFileId, pageIndex),
		);
		const boundFilePath = await decryptFieldOrPlaceholder(
			userKey,
			occurrence.filePath,
			placeholder,
			UNREADABLE_FIELD_KEYS.occurrenceFilePath(termId, pdfFileId, pageIndex),
			() => CIPHER_CONTEXTS.occurrenceFilePath(termId, pdfFileId, pageIndex),
		);

		return ({ ...occurrence, filePath: boundFilePath.value, text: boundText.value });
	}

	/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
	const text = await decryptOccurrenceText(userKey, occurrence.text, placeholder);
	rememberUnreadableField(UNREADABLE_FIELD_KEYS.occurrenceText(termId, pdfFileId, pageIndex), text);
	const filePath = await decryptFieldOrPlaceholder(
		userKey,
		occurrence.filePath,
		placeholder,
		UNREADABLE_FIELD_KEYS.occurrenceFilePath(termId, pdfFileId, pageIndex),
	);

	return ({ ...occurrence, filePath: filePath.value, text: text.value });
};

/**
 * Same as `decryptVocabularyTermsFromApi`, but per item tolerant (A11): a value that cannot be decrypted becomes
 * `placeholder` (and is logged) instead of making the whole list fail; a term without occurrence gets an empty one.
 * Unreadable values are remembered (S8) so saving the term sends them back unchanged.
 * With `options.bound`: a value that is not a v2 envelope of its own location is unreadable (placeholder).
 */
export const decryptVocabularyTermsFromApiSafely = async (
	userKey: CryptoKey,
	terms: Array<SavedVocabularyTerm>,
	placeholder: string,
	options?: VocabularyBindingOptions,
): Promise<Array<SavedVocabularyTerm>> => {
	const output: Array<SavedVocabularyTerm> = [];

	for (const term of terms) {
		const occurrence = term.occurrence
			? await decryptOccurrenceSafely(userKey, term.id, term.occurrence, placeholder, options)
			: EMPTY_OCCURRENCE;
		const translations: Record<string, string> = {};
		for (const [locale, value] of Object.entries(term.translations ?? {})) {
			translations[locale] = typeof value === "string"
				? (await decryptFieldOrPlaceholder(
					userKey,
					value,
					placeholder,
					UNREADABLE_FIELD_KEYS.translation(term.id, locale),
					/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
					options?.bound ? () => CIPHER_CONTEXTS.translation(term.id, locale) : undefined,
				)).value
				: value;
		}

		if (term.occurrences) {
			const occurrences = [];
			for (const item of term.occurrences) {
				occurrences.push(await decryptOccurrenceSafely(userKey, term.id, item, placeholder, options));
			}

			output.push({ ...term, occurrence, occurrences, translations });
			continue;
		}

		output.push({ ...term, occurrence, translations });
	}

	return (output);
};
