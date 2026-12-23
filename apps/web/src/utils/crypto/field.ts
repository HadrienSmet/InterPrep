import { base64ToBytes, bytesToBase64 } from "../compression";

import { buildAad, CipherContext } from "./cipherContext";
import { decoder, decryptBinary, encoder, encryptBinary } from "./core";
import { DecryptedField, rememberUnreadableField } from "./unreadableFields";

/**
 * Versioned envelope for encrypted string fields (names, paths, titles, translations):
 * `enc:v1:` + base64url without padding of `iv (12 bytes) ‖ AES-GCM ciphertext ‖ 16-byte tag`.
 * base64url is used so an envelope never contains "/" (file paths are split on it by older clients).
 * Any value without this exact shape is a legacy plaintext value and is read as-is.
 * Pinned by fixed vectors in src/test/crypto.ts: never change the layout, add a `v2` prefix instead.
 */
export const ENCRYPTED_FIELD_PREFIX = "enc:v1:";
/**
 * Bound envelope (plan ciphertext-binding §4.5): same layout as v1 under the `enc:v2:` prefix, AES-GCM with
 * AAD = the value's location (`CipherContext`, cipherContext.ts). Only readable at the location it was written for.
 */
export const ENCRYPTED_FIELD_PREFIX_V2 = "enc:v2:";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const ENCRYPTED_FIELD_PATTERN = /^enc:v1:[A-Za-z0-9_-]+$/;
const ENCRYPTED_FIELD_PATTERN_V2 = /^enc:v2:[A-Za-z0-9_-]+$/;
/** base64url length of the smallest possible envelope body (IV + tag, empty plaintext) */
const MIN_BODY_LENGTH = Math.ceil(((IV_LENGTH + TAG_LENGTH) * 4) / 3);

export const bytesToBase64Url = (bytes: Uint8Array): string => (
	bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
);
export const base64UrlToBytes = (value: string): Uint8Array => {
	const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
	const padding = "=".repeat((4 - (base64.length % 4)) % 4);

	return (base64ToBytes(base64 + padding));
};

/** True when the value has the shape of an encrypted field envelope (it is not decrypted here). */
export const isEncryptedField = (value: unknown): value is string => (
	typeof value === "string" &&
	ENCRYPTED_FIELD_PATTERN.test(value) &&
	value.length - ENCRYPTED_FIELD_PREFIX.length >= MIN_BODY_LENGTH &&
	(value.length - ENCRYPTED_FIELD_PREFIX.length) % 4 !== 1
);
/** True when the value has the shape of a bound `enc:v2:` envelope (it is not decrypted here). */
export const isEncryptedFieldV2 = (value: unknown): value is string => (
	typeof value === "string" &&
	ENCRYPTED_FIELD_PATTERN_V2.test(value) &&
	value.length - ENCRYPTED_FIELD_PREFIX_V2.length >= MIN_BODY_LENGTH &&
	(value.length - ENCRYPTED_FIELD_PREFIX_V2.length) % 4 !== 1
);
/** True when the value is a non-empty legacy plaintext value that still has to be encrypted. */
export const isLegacyPlaintextField = (value: unknown): value is string => (
	typeof value === "string" && value !== "" && !isEncryptedField(value) && !isEncryptedFieldV2(value)
);

/** Thrown when a bound read (with a context) gets a non-empty value that is not a well-formed `enc:v2:` envelope. */
export class UnreadableCipherError extends Error {
	constructor() {
		super("The value is not a bound encrypted envelope.");
		this.name = "UnreadableCipherError";
	}
}

const packEnvelope = (prefix: string, iv: Uint8Array, payload: Uint8Array): string => {
	const packed = new Uint8Array(iv.byteLength + payload.byteLength);
	packed.set(iv, 0);
	packed.set(payload, iv.byteLength);

	return (`${prefix}${bytesToBase64Url(packed)}`);
};
const encryptFieldV2 = async (key: CryptoKey, value: string, context: CipherContext): Promise<string> => {
	if (value === "" || isEncryptedFieldV2(value)) {
		return (value);
	}

	const { iv, payload } = await encryptBinary(key, encoder.encode(value).buffer, buildAad(context));

	return (packEnvelope(ENCRYPTED_FIELD_PREFIX_V2, iv, payload));
};
const decryptFieldV2 = async (key: CryptoKey, value: string, context: CipherContext): Promise<string> => {
	if (value === "") {
		return (value);
	}
	if (!isEncryptedFieldV2(value)) {
		throw new UnreadableCipherError();
	}

	const packed = base64UrlToBytes(value.slice(ENCRYPTED_FIELD_PREFIX_V2.length));
	const decrypted = await decryptBinary(key, {
		iv: packed.slice(0, IV_LENGTH),
		payload: packed.slice(IV_LENGTH),
	}, buildAad(context));

	return (decoder.decode(decrypted));
};

/**
 * Encrypts a string field into an envelope. The empty string stays empty: AES-GCM preserves lengths, so its
 * ciphertext would reveal the same thing, and required-but-empty values keep their meaning.
 * Already encrypted values are returned unchanged (never encrypted twice).
 * With `context`: bound `enc:v2:` envelope (AAD = the value's location); a v2 envelope is returned unchanged (S8).
 */
export const encryptField = async (key: CryptoKey, value: string, context?: CipherContext): Promise<string> => {
	if (context !== undefined) {
		return (encryptFieldV2(key, value, context));
	}

	/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
	if (value === "" || isEncryptedField(value)) {
		return (value);
	}

	const { iv, payload } = await encryptBinary(key, encoder.encode(value).buffer);

	return (packEnvelope(ENCRYPTED_FIELD_PREFIX, iv, payload));
};
/**
 * Decrypts an envelope. Legacy plaintext values (anything that is not an envelope) are returned as-is.
 * Throws when an envelope cannot be decrypted (wrong key or altered value), like the other decrypt helpers.
 * With `context`: only a well-formed `enc:v2:` envelope bound to this location is decrypted (`""` stays `""`); any
 * other non-empty value (v1 envelope, `{iv, payload}` JSON, plaintext) throws `UnreadableCipherError`.
 */
export const decryptField = async (key: CryptoKey, value: string, context?: CipherContext): Promise<string> => {
	if (context !== undefined) {
		return (decryptFieldV2(key, value, context));
	}

	/** @deprecated transitional (ciphertext-binding), removed by WP-10 */
	if (!isEncryptedField(value)) {
		return (value);
	}

	const packed = base64UrlToBytes(value.slice(ENCRYPTED_FIELD_PREFIX.length));
	const decrypted = await decryptBinary(key, {
		iv: packed.slice(0, IV_LENGTH),
		payload: packed.slice(IV_LENGTH),
	});

	return (decoder.decode(decrypted));
};
/**
 * Per-item tolerant variant of `decryptField` for lists (A11): an envelope that cannot be decrypted (altered value)
 * gives `placeholder` as `value` (with `unreadable: true` and the original `raw` value) instead of making the whole
 * list fail. The failure is logged.
 * With `fieldKey` (see `UNREADABLE_FIELD_KEYS`), an unreadable value is remembered so save paths send the original
 * value back instead of the placeholder (S8, `restoreUnreadableField`).
 * With `context` (bound read): a value that is not a v2 envelope of this location is unreadable. The context may be
 * given lazily so an invalid component (e.g. a non-UUID id returned by the API) also gives the placeholder.
 */
export const decryptFieldOrPlaceholder = async (
	key: CryptoKey,
	value: string,
	placeholder: string,
	fieldKey?: string,
	context?: CipherContext | (() => CipherContext),
): Promise<DecryptedField> => {
	let field: DecryptedField;
	try {
		const resolvedContext = typeof context === "function" ? context() : context;
		field = { raw: value, unreadable: false, value: await decryptField(key, value, resolvedContext) };
	} catch (error) {
		console.error("A field could not be decrypted: a placeholder is displayed instead.\nError: ", error);
		field = { raw: value, unreadable: true, value: placeholder };
	}

	if (fieldKey !== undefined) {
		rememberUnreadableField(fieldKey, field);
	}

	return (field);
};
/** Display value when the key is not available yet (locked session): envelopes are hidden, legacy values shown. */
export const getLockedFieldValue = (value: string): string => (isEncryptedField(value) || isEncryptedFieldV2(value) ? "" : value);

/**
 * Encrypts every value of a map (e.g. vocabulary translations: locale → text); keys (locale codes) stay in clear.
 * With `contextForKey`, each value is bound to its own location (e.g. `CIPHER_CONTEXTS.translation(termId, locale)`).
 */
export const encryptFieldsRecord = async (
	key: CryptoKey,
	record: Record<string, string>,
	contextForKey?: (recordKey: string) => CipherContext,
): Promise<Record<string, string>> => {
	const output: Record<string, string> = {};
	for (const [recordKey, value] of Object.entries(record)) {
		output[recordKey] = typeof value === "string" ? await encryptField(key, value, contextForKey?.(recordKey)) : value;
	}

	return (output);
};
/** Decrypts every value of a map; legacy plaintext values (and mixed maps) are accepted, except in bound mode (`contextForKey`). */
export const decryptFieldsRecord = async (
	key: CryptoKey,
	record: Record<string, string>,
	contextForKey?: (recordKey: string) => CipherContext,
): Promise<Record<string, string>> => {
	const output: Record<string, string> = {};
	for (const [recordKey, value] of Object.entries(record ?? {})) {
		output[recordKey] = typeof value === "string" ? await decryptField(key, value, contextForKey?.(recordKey)) : value;
	}

	return (output);
};
