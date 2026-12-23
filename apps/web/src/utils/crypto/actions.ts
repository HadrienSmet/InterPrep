import { FileAction } from "@repo/types";

import { safeJsonParse } from "../json";

import { CIPHER_CONTEXTS } from "./cipherContext";
import { decryptField, encryptField } from "./field";

/**
 * The actions must be an `enc:v2:` envelope of `JSON.stringify(actions)` bound to this file (column `actions`);
 * anything else throws (`UnreadableCipherError` or a GCM failure).
 */
export const decryptActions = async (userKey: CryptoKey, actions: string, fileId: string): Promise<Record<number, FileAction>> => (
	safeJsonParse<Record<number, FileAction>>(await decryptField(userKey, actions, CIPHER_CONTEXTS.fileActions(fileId)))
);
/** `enc:v2:` envelope of `JSON.stringify(actions)` bound to this file (column `actions`). */
export const encryptActions = async (userKey: CryptoKey, actions: Record<number, FileAction>, fileId: string): Promise<string> => (
	encryptField(userKey, JSON.stringify(actions), CIPHER_CONTEXTS.fileActions(fileId))
);
