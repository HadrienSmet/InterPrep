/**
 * Independent re-implementation (Node web crypto, no app code) of the client-side encryption contract described in
 * docs/security-and-encryption.md. The fake backend knows the test user's password, so it can:
 * - seed encrypted data exactly like the browser would store it;
 * - decrypt what the browser sent, to prove it was encrypted with the user's key (and not stored in clear).
 */

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 250_000;
const IV_LENGTH = 12;
export const ENCRYPTED_FIELD_PREFIX = "enc:v1:";
const ENCRYPTED_FIELD_PATTERN = /^enc:v1:[A-Za-z0-9_-]+$/;

/** `{ iv, payload }` JSON used for actions and vocabulary occurrence texts */
export type EncryptedResource = {
	readonly iv: Array<number>;
	readonly payload: Array<number>;
};

// ---------- Encoding helpers (no Buffer: the e2e code only relies on web APIs) ----------
export const bytesToBase64 = (bytes: Uint8Array): string => {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);

	return (btoa(binary));
};
export const base64ToBytes = (value: string): Uint8Array<ArrayBuffer> => (
	Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
);
const toBase64Url = (bytes: Uint8Array): string => (
	bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
);
const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> => {
	const base64 = value.replace(/-/g, "+").replace(/_/g, "/");

	return (base64ToBytes(base64 + "=".repeat((4 - (base64.length % 4)) % 4)));
};

const transform = async (bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> => {
	const output = new Blob([bytes]).stream().pipeThrough(stream);

	return (new Uint8Array(await new Response(output).arrayBuffer()));
};
export const gzip = (bytes: Uint8Array<ArrayBuffer>) => transform(bytes, new CompressionStream("gzip"));
export const gunzip = (bytes: Uint8Array<ArrayBuffer>) => transform(bytes, new DecompressionStream("gzip"));
export const sha256Base64 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> => (
	bytesToBase64(new Uint8Array(await subtle.digest("SHA-256", bytes)))
);

// ---------- Key ----------
export const randomSaltBase64 = (): string => bytesToBase64(globalThis.crypto.getRandomValues(new Uint8Array(16)));

/** PBKDF2-SHA-256 × 250 000 → AES-GCM 256, like `deriveKey` in apps/web/src/utils/crypto/userKey.ts */
export const deriveUserKey = async (password: string, saltBase64: string): Promise<CryptoKey> => {
	const baseKey = await subtle.importKey("raw", encoder.encode(password), { name: "PBKDF2" }, false, ["deriveKey"]);

	return (subtle.deriveKey(
		{ hash: "SHA-256", iterations: PBKDF2_ITERATIONS, name: "PBKDF2", salt: base64ToBytes(saltBase64) },
		baseKey,
		{ length: 256, name: "AES-GCM" },
		false,
		["encrypt", "decrypt"],
	));
};

const encryptBytes = async (key: CryptoKey, plain: Uint8Array<ArrayBuffer>) => {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
	const payload = new Uint8Array(await subtle.encrypt({ iv, name: "AES-GCM" }, key, plain));

	return ({ iv, payload });
};
const decryptBytes = async (key: CryptoKey, iv: Uint8Array<ArrayBuffer>, payload: Uint8Array<ArrayBuffer>) => (
	new Uint8Array(await subtle.decrypt({ iv, name: "AES-GCM" }, key, payload))
);

// ---------- String fields (`enc:v1:` envelopes) ----------
export const isEncryptedField = (value: unknown): value is string => (
	typeof value === "string" && ENCRYPTED_FIELD_PATTERN.test(value)
);
export const encryptField = async (key: CryptoKey, value: string): Promise<string> => {
	const { iv, payload } = await encryptBytes(key, encoder.encode(value));
	const packed = new Uint8Array(iv.length + payload.length);
	packed.set(iv, 0);
	packed.set(payload, iv.length);

	return (`${ENCRYPTED_FIELD_PREFIX}${toBase64Url(packed)}`);
};
/** Throws when the value is not an envelope: the tests expect every user string to be encrypted. */
export const decryptField = async (key: CryptoKey, value: string): Promise<string> => {
	if (!isEncryptedField(value)) {
		throw new Error(`Expected an encrypted field envelope, received ${JSON.stringify(value)}`);
	}

	const packed = fromBase64Url(value.slice(ENCRYPTED_FIELD_PREFIX.length));

	return (decoder.decode(await decryptBytes(key, packed.slice(0, IV_LENGTH), packed.slice(IV_LENGTH))));
};

// ---------- `{ iv, payload }` JSON resources ----------
export const encryptResource = async (key: CryptoKey, plaintext: string): Promise<string> => {
	const { iv, payload } = await encryptBytes(key, encoder.encode(plaintext));
	const resource: EncryptedResource = { iv: Array.from(iv), payload: Array.from(payload) };

	return (JSON.stringify(resource));
};
export const decryptResource = async (key: CryptoKey, serialised: string): Promise<string> => {
	const { iv, payload } = JSON.parse(serialised) as EncryptedResource;

	return (decoder.decode(await decryptBytes(key, new Uint8Array(iv), new Uint8Array(payload))));
};

// ---------- PDF bytes (`iv ‖ ciphertext`) ----------
export const encryptPdfBytes = async (key: CryptoKey, pdf: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> => {
	const { iv, payload } = await encryptBytes(key, pdf);
	const packed = new Uint8Array(iv.length + payload.length);
	packed.set(iv, 0);
	packed.set(payload, iv.length);

	return (packed);
};
export const decryptPdfBytes = (key: CryptoKey, packed: Uint8Array<ArrayBuffer>) => (
	decryptBytes(key, packed.slice(0, IV_LENGTH), packed.slice(IV_LENGTH))
);

// ---------- File actions (base64 of gzip of the `{ iv, payload }` JSON) ----------
export const decodeStoredActions = async (key: CryptoKey, storedBase64: string): Promise<Record<string, unknown>> => {
	const json = decoder.decode(await gunzip(base64ToBytes(storedBase64)));

	return (JSON.parse(await decryptResource(key, json)) as Record<string, unknown>);
};
