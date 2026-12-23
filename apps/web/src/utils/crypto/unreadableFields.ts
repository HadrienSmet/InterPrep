import { CIPHER_CONTEXTS, getCipherContextKey } from "./cipherContext";

/**
 * S8: a value that cannot be decrypted is displayed as a placeholder ("Unreadable item"). Saving the item must never
 * encrypt that placeholder over the real value. Every tolerant decryption remembers here, per field, the original
 * value (`raw`, as received from the API) and the placeholder shown instead; save paths call `restoreUnreadableField`
 * and, as long as the user did not type a new value, send the original value back unchanged (never re-encrypted, so
 * a value injected by the server is never laundered into a genuine envelope).
 * Only values the server already has are kept: nothing secret is stored.
 */

/** Result of a tolerant decryption */
export type DecryptedField = {
	/** Value as received from the API */
	readonly raw: string;
	/** True when `raw` could not be decrypted: `value` is then the placeholder */
	readonly unreadable: boolean;
	/** Decrypted value, or the placeholder */
	readonly value: string;
};

type UnreadableField = {
	readonly raw: string;
	readonly shown: string;
};

/**
 * Stable identifier of each field that can hold an unreadable value: the AAD string of its cipher context, so the S8
 * key and the location the value is bound to can never diverge. Throws on an invalid id (like the context builders):
 * tolerant readers pass it lazily (`decryptFieldOrPlaceholder`).
 */
export const UNREADABLE_FIELD_KEYS = {
	colorPanelName: (panelId: string) => getCipherContextKey(CIPHER_CONTEXTS.colorPanelName(panelId)),
	colorSwatchName: (swatchId: string) => getCipherContextKey(CIPHER_CONTEXTS.colorSwatchName(swatchId)),
	fileName: (fileId: string) => getCipherContextKey(CIPHER_CONTEXTS.fileName(fileId)),
	filePath: (fileId: string) => getCipherContextKey(CIPHER_CONTEXTS.filePath(fileId)),
	occurrenceFilePath: (termId: string, pdfFileId: string, pageIndex: number) => (
		getCipherContextKey(CIPHER_CONTEXTS.occurrenceFilePath(termId, pdfFileId, pageIndex))
	),
	occurrenceText: (termId: string, pdfFileId: string, pageIndex: number) => (
		getCipherContextKey(CIPHER_CONTEXTS.occurrenceText(termId, pdfFileId, pageIndex))
	),
	preparationTitle: (preparationId: string) => getCipherContextKey(CIPHER_CONTEXTS.preparationTitle(preparationId)),
	translation: (termId: string, locale: string) => getCipherContextKey(CIPHER_CONTEXTS.translation(termId, locale)),
	workspaceName: (workspaceId: string) => getCipherContextKey(CIPHER_CONTEXTS.workspaceName(workspaceId)),
};

const unreadableFields = new Map<string, UnreadableField>();

/** Remembers the original value of an unreadable field (a readable result forgets a previous unreadable one) */
export const rememberUnreadableField = (fieldKey: string, field: DecryptedField) => {
	if (field.unreadable) {
		unreadableFields.set(fieldKey, { raw: field.raw, shown: field.value });
	} else {
		unreadableFields.delete(fieldKey);
	}
};
/**
 * Value to encrypt and send for a field: its original (undecryptable) value when it is unreadable and still shows the
 * placeholder, otherwise `value` itself (readable field, or a new value typed by the user).
 */
export const restoreUnreadableField = (fieldKey: string, value: string): string => {
	const field = unreadableFields.get(fieldKey);

	return (field?.shown === value ? field.raw : value);
};
/** True when the field is unreadable and still shows the placeholder (editing can be blocked) */
export const isUnreadableField = (fieldKey: string, value: string): boolean => (
	unreadableFields.get(fieldKey)?.shown === value
);
/** Forgets every remembered field (tests, sign-out) */
export const clearUnreadableFields = () => unreadableFields.clear();
