import { base64ToBytes, bytesToBase64 } from "../compression";

import { buildAad, CipherContext } from "./cipherContext";
import { decoder, decryptBinary, encoder, encryptBinary } from "./core";
import { DecryptedField, rememberUnreadableField } from "./unreadableFields";

/**
 * Versioned envelope for encrypted string fields (names, paths, titles, translations, occurrence texts, actions):
 * `enc:v2:` + base64url without padding of `iv (12 bytes) ‖ AES-GCM ciphertext ‖ 16-byte tag`, with
 * AAD = the value's location (`CipherContext`, cipherContext.ts): an envelope is only readable where it was written.
 * base64url is used so an envelope never contains "/" (file paths are split on it).
 * Any other non-empty value (`enc:v1:` envelope, `{iv, payload}` JSON, plaintext) is unreadable, never displayed.
 * Pinned by fixed vectors in src/test/crypto.ts: never change the layout, add a new prefix instead.
 */
export const ENCRYPTED_FIELD_PREFIX = "enc:v2:";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const ENCRYPTED_FIELD_PATTERN = /^enc:v2:[A-Za-z0-9_-]+$/;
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

/** True when the value has the shape of an `enc:v2:` envelope (it is not decrypted here). */
export const isEncryptedField = (value: unknown): value is string => (
	typeof value === "string" &&
	ENCRYPTED_FIELD_PATTERN.test(value) &&
	value.length - ENCRYPTED_FIELD_PREFIX.length >= MIN_BODY_LENGTH &&
	(value.length - ENCRYPTED_FIELD_PREFIX.length) % 4 !== 1
);

/** Thrown when a read gets a non-empty value that is not a well-formed `enc:v2:` envelope. */
export class UnreadableCipherError extends Error {
	constructor() {
		super("The value is not a bound encrypted envelope.");
		this.name = "UnreadableCipherError";
	}
}

/**
 * Encrypts a string field into an envelope bound to `context`. The empty string stays empty: AES-GCM preserves
 * lengths, so its ciphertext would reveal the same thing, and required-but-empty values keep their meaning.
 * A v2 envelope is returned unchanged (never encrypted twice, S8).
 */
export const encryptField = async (key: CryptoKey, value: string, context: CipherContext): Promise<string> => {
	if (value === "" || isEncryptedField(value)) {
		return (value);
	}

	const { iv, payload } = await encryptBinary(key, encoder.encode(value).buffer, buildAad(context));
	const packed = new Uint8Array(iv.byteLength + payload.byteLength);
	packed.set(iv, 0);
	packed.set(payload, iv.byteLength);

	return (`${ENCRYPTED_FIELD_PREFIX}${bytesToBase64Url(packed)}`);
};
/**
 * Decrypts an envelope bound to `context` (`""` stays `""`). Any other non-empty value (v1 envelope, `{iv, payload}`
 * JSON, plaintext) throws `UnreadableCipherError`; an envelope of another location, another key or altered throws the
 * AES-GCM error.
 */
export const decryptField = async (key: CryptoKey, value: string, context: CipherContext): Promise<string> => {
	if (value === "") {
		return (value);
	}
	if (!isEncryptedField(value)) {
		throw new UnreadableCipherError();
	}

	const packed = base64UrlToBytes(value.slice(ENCRYPTED_FIELD_PREFIX.length));
	const decrypted = await decryptBinary(key, {
		iv: packed.slice(0, IV_LENGTH),
		payload: packed.slice(IV_LENGTH),
	}, buildAad(context));

	return (decoder.decode(decrypted));
};
/**
 * Per-item tolerant variant of `decryptField` for lists (A11): a value that cannot be decrypted gives `placeholder` as
 * `value` (with `unreadable: true` and the original `raw` value) instead of making the whole list fail. The failure
 * is logged.
 * With `fieldKey` (see `UNREADABLE_FIELD_KEYS`), an unreadable value is remembered so save paths send the original
 * value back instead of the placeholder (S8, `restoreUnreadableField`).
 * The field key and the context may be given lazily so an invalid component (e.g. a non-UUID id returned by the API)
 * also gives the placeholder instead of throwing.
 */
export const decryptFieldOrPlaceholder = async (
	key: CryptoKey,
	value: string,
	placeholder: string,
	fieldKey: string | (() => string) | undefined,
	context: CipherContext | (() => CipherContext),
): Promise<DecryptedField> => {
	let field: DecryptedField;
	let resolvedFieldKey: string | undefined;
	try {
		resolvedFieldKey = typeof fieldKey === "function" ? fieldKey() : fieldKey;
		const resolvedContext = typeof context === "function" ? context() : context;
		field = { raw: value, unreadable: false, value: await decryptField(key, value, resolvedContext) };
	} catch (error) {
		console.error("A field could not be decrypted: a placeholder is displayed instead.\nError: ", error);
		field = { raw: value, unreadable: true, value: placeholder };
	}

	if (resolvedFieldKey !== undefined) {
		rememberUnreadableField(resolvedFieldKey, field);
	}

	return (field);
};
/** Display value when the key is not available yet (locked session): every non-empty value is hidden. */
export const getLockedFieldValue = (_value: string): string => "";

/**
 * Encrypts every value of a map (e.g. vocabulary translations: locale → text); keys (locale codes) stay in clear.
 * Each value is bound to its own location (e.g. `CIPHER_CONTEXTS.translation(termId, locale)`).
 */
export const encryptFieldsRecord = async (
	key: CryptoKey,
	record: Record<string, string>,
	contextForKey: (recordKey: string) => CipherContext,
): Promise<Record<string, string>> => {
	const output: Record<string, string> = {};
	for (const [recordKey, value] of Object.entries(record)) {
		output[recordKey] = typeof value === "string" ? await encryptField(key, value, contextForKey(recordKey)) : value;
	}

	return (output);
};
/** Decrypts every value of a map, each bound to its own location; a non-v2 value throws `UnreadableCipherError`. */
export const decryptFieldsRecord = async (
	key: CryptoKey,
	record: Record<string, string>,
	contextForKey: (recordKey: string) => CipherContext,
): Promise<Record<string, string>> => {
	const output: Record<string, string> = {};
	for (const [recordKey, value] of Object.entries(record ?? {})) {
		output[recordKey] = typeof value === "string" ? await decryptField(key, value, contextForKey(recordKey)) : value;
	}

	return (output);
};
