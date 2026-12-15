/**
 * S8: a value that cannot be decrypted is displayed as a placeholder ("Unreadable item"). Saving the item must never
 * encrypt that placeholder over the real value. Every tolerant decryption remembers here, per field, the original
 * value (`raw`, an `enc:v1:` envelope or an `{iv, payload}` JSON) and the placeholder shown instead; save paths call
 * `restoreUnreadableField` before encrypting: as long as the user did not type a new value, the original value is sent
 * back unchanged (`encryptField` never re-encrypts an envelope).
 * Only ciphertexts the server already has are kept: nothing secret is stored.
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

/** Stable identifier of each field that can hold an unreadable value (server ids only: unreadable values come from the API) */
export const UNREADABLE_FIELD_KEYS = {
	colorPanelName: (panelId: string) => `colorPanel:${panelId}:name`,
	colorSwatchName: (swatchId: string) => `colorSwatch:${swatchId}:name`,
	fileName: (fileId: string) => `file:${fileId}:name`,
	filePath: (fileId: string) => `file:${fileId}:filePath`,
	occurrenceFilePath: (termId: string, pdfFileId: string, pageIndex: number) => `occurrence:${termId}:${pdfFileId}:${pageIndex}:filePath`,
	occurrenceText: (termId: string, pdfFileId: string, pageIndex: number) => `occurrence:${termId}:${pdfFileId}:${pageIndex}:text`,
	preparationTitle: (preparationId: string) => `preparation:${preparationId}:title`,
	translation: (termId: string, locale: string) => `term:${termId}:translation:${locale}`,
	workspaceName: (workspaceId: string) => `workspace:${workspaceId}:name`,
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
