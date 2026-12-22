import { argon2id } from "hash-wasm";

import { base64ToBytes, bytesToBase64 } from "../compression";

import { encoder } from "./core";
import { base64UrlToBytes, bytesToBase64Url } from "./field";
import { toArrayBuffer } from "./userKey";

/**
 * Key hierarchy of v2 accounts (docs/plans/2026-12-22-key-management/plan.md §4.1, §4.7):
 * password → Argon2id → master → HKDF → { authKey (sent to the server), KEK (never leaves the browser) };
 * the data key (DEK) is stored on the server only wrapped by the KEK (and by the recovery KEK).
 * Every constant below is part of the encryption contract and is pinned by vectors in src/test/crypto.ts:
 * changing one makes every v2 account unreadable.
 */
export type KdfParams = {
	readonly algo: "argon2id";
	readonly memoryKiB: number;
	readonly iterations: number;
	readonly parallelism: number;
};

export type AccountSecrets = {
	readonly authKey: string;
	readonly kek: CryptoKey;
};

export type RecoverySecrets = {
	readonly recoveryAuth: string;
	readonly recoveryKek: CryptoKey;
};

type DerivedSecretAndWrappingKey = {
	readonly secret: string;
	readonly wrappingKey: CryptoKey;
};

export const DEFAULT_KDF_PARAMS: KdfParams = {
	algo: "argon2id",
	memoryKiB: 65536,
	iterations: 3,
	parallelism: 1,
};

/**
 * Same bounds as the server's validation (plan §4.7). Checked in the browser too, so that a compromised server cannot
 * downgrade the KDF (weak params at prelogin) to make the `authKey` it receives cheap to brute-force.
 */
export const KDF_PARAMS_BOUNDS = {
	memoryKiB: { min: 19456, max: 1048576 },
	iterations: { min: 2, max: 10 },
	parallelism: { min: 1, max: 4 },
} as const;

export const WRAPPED_DATA_KEY_PREFIX = "dek:v1:";

const KDF_SALT_LENGTH = 16;
const MASTER_KEY_LENGTH = 32;
const IV_LENGTH = 12;
const LEGACY_PBKDF2_ITERATIONS = 250_000;
const WRAPPED_DATA_KEY_PATTERN = /^dek:v1:[A-Za-z0-9_-]{80}$/;
const WRAPPED_DATA_KEY_AAD = encoder.encode("leonor/dek/v1");
const HKDF_INFO = {
	auth: "leonor/v2/auth",
	kek: "leonor/v2/kek",
	recoveryAuth: "leonor/v2/recovery-auth",
	recoveryKek: "leonor/v2/recovery-kek",
} as const;
const AES_GCM_256 = { name: "AES-GCM", length: 256 } as const;

const importHkdfKey = (inputKeyMaterial: Uint8Array): Promise<CryptoKey> => (
	crypto.subtle.importKey("raw", toArrayBuffer(inputKeyMaterial), "HKDF", false, ["deriveBits", "deriveKey"])
);

const getHkdfParams = (info: string): HkdfParams => ({
	name: "HKDF",
	hash: "SHA-256",
	salt: new ArrayBuffer(0),
	info: encoder.encode(info),
});

/** Derives a 256-bit secret (standard base64) and a non-extractable AES-GCM 256 wrapping key from the same input. */
const deriveSecretAndWrappingKey = async (
	inputKeyMaterial: Uint8Array,
	secretInfo: string,
	wrappingKeyInfo: string,
): Promise<DerivedSecretAndWrappingKey> => {
	const hkdfKey = await importHkdfKey(inputKeyMaterial);
	const secretBits = await crypto.subtle.deriveBits(getHkdfParams(secretInfo), hkdfKey, 256);
	const wrappingKey = await crypto.subtle.deriveKey(
		getHkdfParams(wrappingKeyInfo),
		hkdfKey,
		AES_GCM_256,
		false,
		["wrapKey", "unwrapKey"],
	);

	return ({ secret: bytesToBase64(new Uint8Array(secretBits)), wrappingKey });
};

/** 16 random bytes, standard base64 (24 characters). */
export const generateKdfSalt = (): string => (
	bytesToBase64(crypto.getRandomValues(new Uint8Array(KDF_SALT_LENGTH)))
);

type IntegerBounds = {
	readonly min: number;
	readonly max: number;
};

const isIntegerInBounds = (value: unknown, bounds: IntegerBounds): boolean => (
	typeof value === "number" && Number.isInteger(value) && value >= bounds.min && value <= bounds.max
);

/** Throws unless `params` is an Argon2id parameter set within KDF_PARAMS_BOUNDS (integers only). */
export const assertKdfParams: (params: unknown) => asserts params is KdfParams = (params) => {
	if (typeof params !== "object" || params === null) {
		throw new Error("Invalid key derivation parameters");
	}

	const candidate = params as Record<string, unknown>;
	if (candidate.algo !== "argon2id") {
		throw new Error(`Unsupported key derivation algorithm: ${String(candidate.algo)}`);
	}
	if (
		!isIntegerInBounds(candidate.memoryKiB, KDF_PARAMS_BOUNDS.memoryKiB) ||
		!isIntegerInBounds(candidate.iterations, KDF_PARAMS_BOUNDS.iterations) ||
		!isIntegerInBounds(candidate.parallelism, KDF_PARAMS_BOUNDS.parallelism)
	) {
		throw new Error("Key derivation parameters out of bounds");
	}
};

/**
 * Argon2id(NFC password UTF-8, kdfSalt) → 32-byte master secret. Slow on purpose (≈ 64 MiB, see DEFAULT_KDF_PARAMS).
 * The password is NFC-normalised so the same password typed on another OS / keyboard (composed or decomposed
 * accents) derives the same key. The legacy derivation does not normalise and must stay that way.
 */
export const deriveMasterKey = async (password: string, kdfSalt: string, params: KdfParams): Promise<Uint8Array> => {
	assertKdfParams(params);

	return (argon2id({
		password: password.normalize("NFC"),
		salt: base64ToBytes(kdfSalt),
		memorySize: params.memoryKiB,
		iterations: params.iterations,
		parallelism: params.parallelism,
		hashLength: MASTER_KEY_LENGTH,
		outputType: "binary",
	}));
};

/** HKDF-SHA-256 (empty salt) of the master: `authKey` (proof sent to the server) and the KEK (kept in the browser). */
export const deriveAccountSecrets = async (master: Uint8Array): Promise<AccountSecrets> => {
	const { secret, wrappingKey } = await deriveSecretAndWrappingKey(master, HKDF_INFO.auth, HKDF_INFO.kek);

	return ({ authKey: secret, kek: wrappingKey });
};

/** HKDF-SHA-256 (empty salt) of the 16 recovery key bytes: high entropy, so no slow KDF is needed. */
export const deriveRecoverySecrets = async (recoveryBytes: Uint8Array): Promise<RecoverySecrets> => {
	const { secret, wrappingKey } = await deriveSecretAndWrappingKey(
		recoveryBytes,
		HKDF_INFO.recoveryAuth,
		HKDF_INFO.recoveryKek,
	);

	return ({ recoveryAuth: secret, recoveryKek: wrappingKey });
};

/** Random data key of a new account. Extractable so it can be wrapped; use `toNonExtractable` for the in-memory key. */
export const generateDataKey = (): Promise<CryptoKey> => (
	crypto.subtle.generateKey(AES_GCM_256, true, ["encrypt", "decrypt"])
);

/** `dek:v1:` + base64url without padding of `iv (12) ‖ AES-GCM(raw DEK 32 B, AAD "leonor/dek/v1") ‖ tag (16)`. */
export const wrapDataKey = async (dek: CryptoKey, kek: CryptoKey): Promise<string> => {
	const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
	const wrapped = await crypto.subtle.wrapKey("raw", dek, kek, {
		name: "AES-GCM",
		iv,
		additionalData: WRAPPED_DATA_KEY_AAD,
	});
	const packed = new Uint8Array(IV_LENGTH + wrapped.byteLength);
	packed.set(iv, 0);
	packed.set(new Uint8Array(wrapped), IV_LENGTH);

	return (`${WRAPPED_DATA_KEY_PREFIX}${bytesToBase64Url(packed)}`);
};

/**
 * Opens a `dek:v1:` envelope. Throws on a malformed envelope, a wrong KEK or an altered value.
 * The key is non-extractable unless `extractable` is set, which is only for re-wrapping it right away
 * (password change, recovery key regeneration).
 */
export const unwrapDataKey = async (wrapped: string, kek: CryptoKey, extractable = false): Promise<CryptoKey> => {
	if (!WRAPPED_DATA_KEY_PATTERN.test(wrapped)) {
		throw new Error("Malformed wrapped data key");
	}

	const packed = base64UrlToBytes(wrapped.slice(WRAPPED_DATA_KEY_PREFIX.length));

	return (crypto.subtle.unwrapKey(
		"raw",
		toArrayBuffer(packed.subarray(IV_LENGTH)),
		kek,
		{ name: "AES-GCM", iv: toArrayBuffer(packed.subarray(0, IV_LENGTH)), additionalData: WRAPPED_DATA_KEY_AAD },
		AES_GCM_256,
		extractable,
		["encrypt", "decrypt"],
	));
};

/**
 * Data key of a legacy (v1) account, bit-identical to `deriveKey` (PBKDF2-SHA-256 × 250 000) but extractable,
 * so it can be wrapped when the account is upgraded: every existing ciphertext stays readable.
 * Kept forever for upgrades: never change it (in particular, never normalise the password here).
 */
export const deriveLegacyDataKey = async (password: string, cryptoSalt: string): Promise<CryptoKey> => {
	const baseKey = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
	const keyBits = await crypto.subtle.deriveBits(
		{
			name: "PBKDF2",
			salt: toArrayBuffer(base64ToBytes(cryptoSalt)),
			iterations: LEGACY_PBKDF2_ITERATIONS,
			hash: "SHA-256",
		},
		baseKey,
		256,
	);

	return (crypto.subtle.importKey("raw", keyBits, AES_GCM_256, true, ["encrypt", "decrypt"]));
};

/** Non-extractable copy of an extractable data key, for the in-memory `userKey`. */
export const toNonExtractable = async (dek: CryptoKey): Promise<CryptoKey> => {
	const rawKey = new Uint8Array(await crypto.subtle.exportKey("raw", dek));
	try {
		return (await crypto.subtle.importKey("raw", rawKey, AES_GCM_256, false, ["encrypt", "decrypt"]));
	} finally {
		rawKey.fill(0);
	}
};
