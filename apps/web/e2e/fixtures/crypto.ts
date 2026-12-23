import { argon2id } from "hash-wasm";

/**
 * Independent re-implementation (Node web crypto + hash-wasm for Argon2id, no app code) of the client-side encryption
 * contract described in docs/security-and-encryption.md (v2 only: values bound to their location by AES-GCM associated
 * data, plan ciphertext-binding §4.2 / §4.5) and of the v2 key hierarchy (plan key-management §4.7).
 * The fake backend knows the test user's password (or data key), so it can:
 * - seed encrypted data exactly like the browser would store it;
 * - decrypt what the browser sent, to prove it was encrypted with the user's key, for this row (and not stored in clear).
 */

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
export const ENCRYPTED_FIELD_PREFIX = "enc:v2:";
const ENCRYPTED_FIELD_PATTERN = /^enc:v2:[A-Za-z0-9_-]+$/;
/** base64url length (no padding) of the smallest envelope body: IV + tag of an empty plaintext */
const MIN_ENVELOPE_BODY_LENGTH = Math.ceil(((IV_LENGTH + TAG_LENGTH) * 4) / 3);

// ---------- Encoding helpers (no Buffer: the e2e code only relies on web APIs) ----------
export const bytesToBase64 = (bytes: Uint8Array): string => {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);

	return (btoa(binary));
};
export const base64ToBytes = (value: string): Uint8Array<ArrayBuffer> => (
	Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
);
export const toBase64Url = (bytes: Uint8Array): string => (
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

// ---------- v2 key hierarchy (password → Argon2id → HKDF → authKey + KEK; wrapped data key) ----------
export type KdfParams = {
	readonly algo: "argon2id";
	readonly iterations: number;
	readonly memoryKiB: number;
	readonly parallelism: number;
};
export const DEFAULT_KDF_PARAMS: KdfParams = { algo: "argon2id", iterations: 3, memoryKiB: 65536, parallelism: 1 };
/**
 * Cheapest parameters the API and the browser accept: used for seeded accounts so that every spec's sign in / unlock
 * stays fast when the workers run in parallel (signups through the browser still use DEFAULT_KDF_PARAMS).
 */
export const SEED_KDF_PARAMS: KdfParams = { algo: "argon2id", iterations: 2, memoryKiB: 19456, parallelism: 1 };
const WRAPPED_DEK_PREFIX = "dek:v1:";
const WRAPPED_DEK_AAD = encoder.encode("leonor/dek/v1");
const AES_GCM_256 = { length: 256, name: "AES-GCM" } as const;

/** Formats checked by the API (docs/api.md, "v2 wire formats") */
export const WIRE_FORMATS = {
	secret: /^[A-Za-z0-9+/]{43}=$/,
	kdfSalt: /^[A-Za-z0-9+/]{22}==$/,
	wrappedDek: /^dek:v1:[A-Za-z0-9_-]{80}$/,
} as const;

const hkdf = async (inputKeyMaterial: Uint8Array<ArrayBuffer>, info: string) => {
	const baseKey = await subtle.importKey("raw", inputKeyMaterial, "HKDF", false, ["deriveBits", "deriveKey"]);
	const params = { hash: "SHA-256", info: encoder.encode(info), name: "HKDF", salt: new Uint8Array() };

	return ({ baseKey, params });
};
/** HKDF-SHA-256 (empty salt) → { 32-byte secret as base64, AES-GCM 256 wrapping key } */
const deriveSecretAndKek = async (inputKeyMaterial: Uint8Array<ArrayBuffer>, secretInfo: string, kekInfo: string) => {
	const secret = await hkdf(inputKeyMaterial, secretInfo);
	const bits = await subtle.deriveBits(secret.params, secret.baseKey, 256);
	const wrapping = await hkdf(inputKeyMaterial, kekInfo);
	const kek = await subtle.deriveKey(wrapping.params, wrapping.baseKey, AES_GCM_256, false, ["wrapKey", "unwrapKey"]);

	return ({ kek, secret: bytesToBase64(new Uint8Array(bits)) });
};

/** Argon2id(NFC password, kdfSalt) → HKDF: what a v2 browser sends (`authKey`) and keeps (`kek`). */
export const deriveAccountSecrets = async (password: string, kdfSalt: string, params: KdfParams) => {
	const master = await argon2id({
		hashLength: 32,
		iterations: params.iterations,
		memorySize: params.memoryKiB,
		outputType: "binary",
		parallelism: params.parallelism,
		password: password.normalize("NFC"),
		salt: base64ToBytes(kdfSalt),
	});
	const { kek, secret } = await deriveSecretAndKek(new Uint8Array(master), "leonor/v2/auth", "leonor/v2/kek");

	return ({ authKey: secret, kek });
};
/** HKDF of the 16 recovery key bytes: `recoveryAuth` (sent) and the recovery KEK. */
export const deriveRecoverySecrets = async (recoveryBytes: Uint8Array<ArrayBuffer>) => {
	const { kek, secret } = await deriveSecretAndKek(recoveryBytes, "leonor/v2/recovery-auth", "leonor/v2/recovery-kek");

	return ({ recoveryAuth: secret, recoveryKek: kek });
};
/** Random extractable AES-GCM 256 data key (DEK) of a v2 account. */
export const generateDataKey = () => subtle.generateKey(AES_GCM_256, true, ["encrypt", "decrypt"]);
export const wrapDataKey = async (dek: CryptoKey, kek: CryptoKey): Promise<string> => {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
	const wrapped = new Uint8Array(await subtle.wrapKey("raw", dek, kek, { additionalData: WRAPPED_DEK_AAD, iv, name: "AES-GCM" }));
	const packed = new Uint8Array(iv.length + wrapped.length);
	packed.set(iv, 0);
	packed.set(wrapped, iv.length);

	return (`${WRAPPED_DEK_PREFIX}${toBase64Url(packed)}`);
};
/** Throws when `kek` does not open the envelope. */
export const unwrapDataKey = (wrapped: string, kek: CryptoKey): Promise<CryptoKey> => {
	const packed = fromBase64Url(wrapped.slice(WRAPPED_DEK_PREFIX.length));

	return (subtle.unwrapKey(
		"raw",
		packed.slice(IV_LENGTH),
		kek,
		{ additionalData: WRAPPED_DEK_AAD, iv: packed.slice(0, IV_LENGTH), name: "AES-GCM" },
		AES_GCM_256,
		true,
		["encrypt", "decrypt"],
	));
};

// ---------- Cipher contexts (AAD, plan ciphertext-binding §4.2) ----------
/** Row ids are lowercase UUID v4 (every row is created with a client id); the API refuses anything else */
export const CLIENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isClientId = (value: unknown): value is string => typeof value === "string" && CLIENT_ID_PATTERN.test(value);

const rowId = (id: string): string => {
	if (!isClientId(id)) throw new Error(`Invalid row id for an AAD: ${JSON.stringify(id)}`);

	return (id);
};
const aad = (...components: Array<string>) => `leonor/enc/v2:${components.join(":")}`;

/** AAD string of every encrypted location: `leonor/enc/v2:<Table>:<rowKey…>:<column>[:<locale>]` */
export const AAD = {
	colorPanelName: (panelId: string) => aad("ColorPanel", rowId(panelId), "name"),
	colorSwatchName: (swatchId: string) => aad("ColorSwatch", rowId(swatchId), "name"),
	fileActions: (fileId: string) => aad("PdfFile", rowId(fileId), "actions"),
	fileContent: (fileId: string) => aad("PdfFile", rowId(fileId), "pdf"),
	fileName: (fileId: string) => aad("PdfFile", rowId(fileId), "name"),
	filePath: (fileId: string) => aad("PdfFile", rowId(fileId), "filePath"),
	occurrenceFilePath: (termId: string, pdfFileId: string, pageIndex: number) => (
		aad("VocabularyOccurrence", rowId(termId), rowId(pdfFileId), String(pageIndex), "filePath")
	),
	occurrenceText: (termId: string, pdfFileId: string, pageIndex: number) => (
		aad("VocabularyOccurrence", rowId(termId), rowId(pdfFileId), String(pageIndex), "text")
	),
	preparationTitle: (preparationId: string) => aad("Preparation", rowId(preparationId), "title"),
	translation: (termId: string, locale: string) => aad("VocabularyTerm", rowId(termId), "translations", locale),
	workspaceName: (workspaceId: string) => aad("Workspace", rowId(workspaceId), "name"),
};

/** AES-GCM with associated data → `iv ‖ ciphertext ‖ tag` */
const encryptBytes = async (key: CryptoKey, plain: Uint8Array<ArrayBuffer>, additionalData: string): Promise<Uint8Array<ArrayBuffer>> => {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
	const payload = new Uint8Array(await subtle.encrypt({ additionalData: encoder.encode(additionalData), iv, name: "AES-GCM" }, key, plain));
	const packed = new Uint8Array(iv.length + payload.length);
	packed.set(iv, 0);
	packed.set(payload, iv.length);

	return (packed);
};
/** Throws when the key or the associated data differ from the encryption ones */
const decryptBytes = async (key: CryptoKey, packed: Uint8Array<ArrayBuffer>, additionalData: string) => (
	new Uint8Array(await subtle.decrypt(
		{ additionalData: encoder.encode(additionalData), iv: packed.slice(0, IV_LENGTH), name: "AES-GCM" },
		key,
		packed.slice(IV_LENGTH),
	))
);

// ---------- String fields (`enc:v2:` envelopes) ----------
/** Shape check of the API (apps/server/src/common/utils/envelope.ts): an `enc:v2:` envelope, not decrypted */
export const isEncryptedEnvelope = (value: unknown): value is string => {
	if (typeof value !== "string" || !ENCRYPTED_FIELD_PATTERN.test(value)) return (false);
	const bodyLength = value.length - ENCRYPTED_FIELD_PREFIX.length;

	return (bodyLength >= MIN_ENVELOPE_BODY_LENGTH && bodyLength % 4 !== 1);
};
/** What the API accepts in an encrypted column: `""` or an envelope */
export const isEncryptedValue = (value: unknown): value is string => value === "" || isEncryptedEnvelope(value);

/** `""` stays `""` (like the browser: an empty value is never encrypted). */
export const encryptField = async (key: CryptoKey, value: string, additionalData: string): Promise<string> => {
	if (value === "") return (value);

	return (`${ENCRYPTED_FIELD_PREFIX}${toBase64Url(await encryptBytes(key, encoder.encode(value), additionalData))}`);
};
/** Throws when the value is not an envelope bound to `additionalData`: the tests expect every user string to be encrypted for its row. */
export const decryptField = async (key: CryptoKey, value: string, additionalData: string): Promise<string> => {
	if (value === "") return (value);
	if (!isEncryptedEnvelope(value)) {
		throw new Error(`Expected an encrypted field envelope, received ${JSON.stringify(value)}`);
	}

	return (decoder.decode(await decryptBytes(key, fromBase64Url(value.slice(ENCRYPTED_FIELD_PREFIX.length)), additionalData)));
};

// ---------- PDF bytes (`iv ‖ ciphertext ‖ tag`, bound to the file) ----------
export const encryptPdfBytes = (key: CryptoKey, pdf: Uint8Array<ArrayBuffer>, fileId: string) => encryptBytes(key, pdf, AAD.fileContent(fileId));
export const decryptPdfBytes = (key: CryptoKey, packed: Uint8Array<ArrayBuffer>, fileId: string) => decryptBytes(key, packed, AAD.fileContent(fileId));

// ---------- File actions (base64 of gzip of the `enc:v2:` envelope of the actions JSON, bound to the file) ----------
export const decodeStoredActions = async (key: CryptoKey, storedBase64: string, fileId: string): Promise<Record<string, unknown>> => {
	const envelope = decoder.decode(await gunzip(base64ToBytes(storedBase64)));

	return (JSON.parse(await decryptField(key, envelope, AAD.fileActions(fileId))) as Record<string, unknown>);
};
