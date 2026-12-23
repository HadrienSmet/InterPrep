import { FileAction } from "@repo/types";

import { safeJsonParse } from "../json";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptJson, encryptJson, EncryptedResource } from "./core";
import { decryptField, encryptField } from "./field";

/**
 * With `fileId`: the actions must be an `enc:v2:` envelope of `JSON.stringify(actions)` bound to this file
 * (column `actions`); anything else throws (`UnreadableCipherError` or a GCM failure).
 */
export const decryptActions = async (userKey: CryptoKey, actions: string, fileId?: string): Promise<Record<number, FileAction>> => {
	if (fileId !== undefined) {
		return (safeJsonParse<Record<number, FileAction>>(await decryptField(userKey, actions, CIPHER_CONTEXTS.fileActions(fileId))));
	}

	/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
	const encryptedActions = safeJsonParse<EncryptedResource>(actions);
	const decryptedActions = await decryptJson<Record<number, FileAction>>(userKey, encryptedActions);

	return (decryptedActions);
};
/** With `fileId`: `enc:v2:` envelope of `JSON.stringify(actions)` bound to this file (column `actions`). */
export const encryptActions = async (userKey: CryptoKey, actions: Record<number, FileAction>, fileId?: string): Promise<string> => {
	if (fileId !== undefined) {
		return (encryptField(userKey, JSON.stringify(actions), CIPHER_CONTEXTS.fileActions(fileId)));
	}

	/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
	const encryptedActions = await encryptJson(userKey, actions);

	return (JSON.stringify(encryptedActions));
};
