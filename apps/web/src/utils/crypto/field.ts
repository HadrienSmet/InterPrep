import { base64ToBytes, bytesToBase64 } from "../compression";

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

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const ENCRYPTED_FIELD_PATTERN = /^enc:v1:[A-Za-z0-9_-]+$/;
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
/** True when the value is a non-empty legacy plaintext value that still has to be encrypted. */
export const isLegacyPlaintextField = (value: unknown): value is string => (
	typeof value === "string" && value !== "" && !isEncryptedField(value)
);

/**
 * Encrypts a string field into an envelope. The empty string stays empty: AES-GCM preserves lengths, so its
 * ciphertext would reveal the same thing, and required-but-empty values keep their meaning.
 * Already encrypted values are returned unchanged (never encrypted twice).
 */
export const encryptField = async (key: CryptoKey, value: string): Promise<string> => {
	if (value === "" || isEncryptedField(value)) {
		return (value);
	}

	const { iv, payload } = await encryptBinary(key, encoder.encode(value).buffer);
	const packed = new Uint8Array(iv.byteLength + payload.byteLength);
	packed.set(iv, 0);
	packed.set(payload, iv.byteLength);

	return (`${ENCRYPTED_FIELD_PREFIX}${bytesToBase64Url(packed)}`);
};
/**
 * Decrypts an envelope. Legacy plaintext values (anything that is not an envelope) are returned as-is.
 * Throws when an envelope cannot be decrypted (wrong key or altered value), like the other decrypt helpers.
 */
export const decryptField = async (key: CryptoKey, value: string): Promise<string> => {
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
 */
export const decryptFieldOrPlaceholder = async (
	key: CryptoKey,
	value: string,
	placeholder: string,
	fieldKey?: string,
): Promise<DecryptedField> => {
	let field: DecryptedField;
	try {
		field = { raw: value, unreadable: false, value: await decryptField(key, value) };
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
export const getLockedFieldValue = (value: string): string => (isEncryptedField(value) ? "" : value);

/** Encrypts every value of a map (e.g. vocabulary translations: locale → text); keys (locale codes) stay in clear. */
export const encryptFieldsRecord = async (key: CryptoKey, record: Record<string, string>): Promise<Record<string, string>> => {
	const output: Record<string, string> = {};
	for (const [recordKey, value] of Object.entries(record)) {
		output[recordKey] = typeof value === "string" ? await encryptField(key, value) : value;
	}

	return (output);
};
/** Decrypts every value of a map; legacy plaintext values (and mixed maps) are accepted. */
export const decryptFieldsRecord = async (key: CryptoKey, record: Record<string, string>): Promise<Record<string, string>> => {
	const output: Record<string, string> = {};
	for (const [recordKey, value] of Object.entries(record ?? {})) {
		output[recordKey] = typeof value === "string" ? await decryptField(key, value) : value;
	}

	return (output);
};
