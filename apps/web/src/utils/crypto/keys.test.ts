// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
	bytesToHex,
	hexToBytes,
	LEONOR_CIPHERTEXT_HEX,
	TEST_ARGON2_MASTER_HEX,
	TEST_ARGON2_PARAMS,
	TEST_ARGON2_UNICODE_MASTER_HEX,
	TEST_AUTH_KEY,
	TEST_IV,
	TEST_KEK_BASE64,
	TEST_MASTER_HEX,
	TEST_PASSWORD,
	TEST_RAW_KEY_HEX,
	TEST_RECOVERY_AUTH,
	TEST_RECOVERY_BYTES_HEX,
	TEST_SALT,
	TEST_SALT_BASE64,
	TEST_UNICODE_PASSWORD,
	TEST_WRAPPED_DEK,
	TEST_WRAPPED_DEK_RECOVERY,
	useFixedIv,
} from "@/test/crypto";

import { base64ToBytes } from "../compression";

import {
	assertKdfParams,
	DEFAULT_KDF_PARAMS,
	deriveAccountSecrets,
	deriveLegacyDataKey,
	deriveMasterKey,
	deriveRecoverySecrets,
	generateDataKey,
	generateKdfSalt,
	KDF_PARAMS_BOUNDS,
	KdfParams,
	toNonExtractable,
	unwrapDataKey,
	wrapDataKey,
} from "./keys";
import { deriveKey } from "./userKey";

/** Smallest accepted parameters so round trips stay fast; only the vector tests use TEST_ARGON2_PARAMS. */
const FAST_KDF_PARAMS: KdfParams = { algo: "argon2id", memoryKiB: 19456, iterations: 2, parallelism: 1 };
/** Same password, composed (NFC) and decomposed (NFD) spellings of "è" and "û" */
const COMPOSED_PASSWORD = "Mot de passe tr\u00e8s s\u00fbr";
const DECOMPOSED_PASSWORD = "Mot de passe tre\u0300s su\u0302r";

const importExtractableDataKey = (rawHex: string = TEST_RAW_KEY_HEX): Promise<CryptoKey> => (
	crypto.subtle.importKey("raw", hexToBytes(rawHex), { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
);
const getTestKek = async (): Promise<CryptoKey> => (
	(await deriveAccountSecrets(hexToBytes(TEST_MASTER_HEX))).kek
);
const getOtherKek = async (): Promise<CryptoKey> => (
	(await deriveAccountSecrets(new Uint8Array(32))).kek
);
const encryptWithFixedIv = async (key: CryptoKey, plaintext: string): Promise<string> => {
	const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: TEST_IV }, key, new TextEncoder().encode(plaintext));

	return (bytesToHex(new Uint8Array(encrypted)));
};
const decryptToText = async (key: CryptoKey, iv: Uint8Array<ArrayBuffer>, ciphertext: Uint8Array<ArrayBuffer>): Promise<string> => (
	new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext))
);

describe("DEFAULT_KDF_PARAMS", () => {
	it("is Argon2id, 64 MiB, 3 iterations, 1 lane (plan §4.7)", () => {
		expect(DEFAULT_KDF_PARAMS).toEqual({ algo: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 });
	});
});

describe("generateKdfSalt", () => {
	it("returns 16 random bytes in standard base64", () => {
		const salt = generateKdfSalt();

		expect(salt).toMatch(/^[A-Za-z0-9+/]{22}==$/);
		expect(base64ToBytes(salt)).toHaveLength(16);
		expect(generateKdfSalt()).not.toBe(salt);
	});
});

describe("deriveMasterKey (Argon2id)", () => {
	it("matches the independent argon2 vector", async () => {
		const master = await deriveMasterKey(TEST_PASSWORD, TEST_SALT_BASE64, TEST_ARGON2_PARAMS);

		expect(bytesToHex(master)).toBe(TEST_ARGON2_MASTER_HEX);
	});

	it("hashes the password as UTF-8 (non-ASCII vector)", async () => {
		const master = await deriveMasterKey(TEST_UNICODE_PASSWORD, TEST_SALT_BASE64, TEST_ARGON2_PARAMS);

		expect(bytesToHex(master)).toBe(TEST_ARGON2_UNICODE_MASTER_HEX);
	});

	it("derives the same master from the composed and decomposed spellings of a password (NFC)", async () => {
		expect(DECOMPOSED_PASSWORD).not.toBe(COMPOSED_PASSWORD);
		expect(DECOMPOSED_PASSWORD.normalize("NFC")).toBe(COMPOSED_PASSWORD);

		const composedMaster = await deriveMasterKey(COMPOSED_PASSWORD, TEST_SALT_BASE64, FAST_KDF_PARAMS);
		const decomposedMaster = await deriveMasterKey(DECOMPOSED_PASSWORD, TEST_SALT_BASE64, FAST_KDF_PARAMS);

		expect(bytesToHex(decomposedMaster)).toBe(bytesToHex(composedMaster));
	});

	it.each([
		["a memory below the minimum", { memoryKiB: 19455 }],
		["an extra-large memory", { memoryKiB: 1048577 }],
		["1 iteration", { iterations: 1 }],
		["11 iterations", { iterations: 11 }],
		["0 lanes", { parallelism: 0 }],
		["5 lanes", { parallelism: 5 }],
		["a non-integer value", { memoryKiB: 19456.5 }],
		["a numeric string", { iterations: "3" }],
		["another algorithm", { algo: "pbkdf2-sha256" }],
	])("throws before any derivation for %s", async (_label, override) => {
		// Argon2 itself accepts most of these (e.g. 1 iteration, 5 lanes): only the guard can reject them.
		const params = { ...FAST_KDF_PARAMS, ...override } as unknown as KdfParams;

		expect(() => assertKdfParams(params)).toThrow();
		await expect(deriveMasterKey(TEST_PASSWORD, TEST_SALT_BASE64, params)).rejects.toThrow();
	});
});

describe("assertKdfParams", () => {
	it("accepts the defaults and both ends of every bound", () => {
		const { memoryKiB, iterations, parallelism } = KDF_PARAMS_BOUNDS;

		expect(() => assertKdfParams(DEFAULT_KDF_PARAMS)).not.toThrow();
		expect(() => assertKdfParams({ algo: "argon2id", memoryKiB: memoryKiB.min, iterations: iterations.min, parallelism: parallelism.min })).not.toThrow();
		expect(() => assertKdfParams({ algo: "argon2id", memoryKiB: memoryKiB.max, iterations: iterations.max, parallelism: parallelism.max })).not.toThrow();
	});

	it("pins the bounds of plan §4.7 (same as the server)", () => {
		expect(KDF_PARAMS_BOUNDS).toEqual({
			memoryKiB: { min: 19456, max: 1048576 },
			iterations: { min: 2, max: 10 },
			parallelism: { min: 1, max: 4 },
		});
	});

	it("rejects missing or non-object params", () => {
		expect(() => assertKdfParams(null)).toThrow();
		expect(() => assertKdfParams("argon2id")).toThrow();
		expect(() => assertKdfParams({ algo: "argon2id" })).toThrow();
	});
});

describe("deriveAccountSecrets (HKDF)", () => {
	it("matches the independent authKey vector, which differs from the KEK material", async () => {
		const { authKey } = await deriveAccountSecrets(hexToBytes(TEST_MASTER_HEX));

		expect(authKey).toBe(TEST_AUTH_KEY);
		expect(authKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
		expect(authKey).not.toBe(TEST_KEK_BASE64);
	});

	it("gives a non-extractable KEK restricted to wrapKey / unwrapKey", async () => {
		const kek = await getTestKek();

		expect(kek.extractable).toBe(false);
		expect([...kek.usages].sort()).toEqual(["unwrapKey", "wrapKey"]);
		await expect(crypto.subtle.exportKey("raw", kek)).rejects.toThrow();
	});
});

describe("wrapDataKey / unwrapDataKey", () => {
	it("matches the independent wrap vector with a fixed IV", async () => {
		useFixedIv();
		const dek = await importExtractableDataKey();

		expect(await wrapDataKey(dek, await getTestKek())).toBe(TEST_WRAPPED_DEK);
	});

	it("produces an envelope of the documented shape", async () => {
		const wrapped = await wrapDataKey(await generateDataKey(), await getTestKek());

		expect(wrapped).toMatch(/^dek:v1:[A-Za-z0-9_-]{80}$/);
	});

	it("unwraps the independent vector into the original key", async () => {
		const dek = await unwrapDataKey(TEST_WRAPPED_DEK, await getTestKek(), true);

		expect(bytesToHex(new Uint8Array(await crypto.subtle.exportKey("raw", dek)))).toBe(TEST_RAW_KEY_HEX);
	});

	it("round trips a generated data key", async () => {
		const kek = await getTestKek();
		const dek = await generateDataKey();

		const unwrapped = await unwrapDataKey(await wrapDataKey(dek, kek), kek, true);

		expect(await crypto.subtle.exportKey("raw", unwrapped)).toEqual(await crypto.subtle.exportKey("raw", dek));
	});

	it("returns a non-extractable AES-GCM key by default", async () => {
		const dek = await unwrapDataKey(TEST_WRAPPED_DEK, await getTestKek());

		expect(dek.extractable).toBe(false);
		expect(dek.algorithm).toEqual({ name: "AES-GCM", length: 256 });
		expect([...dek.usages].sort()).toEqual(["decrypt", "encrypt"]);
		await expect(crypto.subtle.exportKey("raw", dek)).rejects.toThrow();
		expect(await encryptWithFixedIv(dek, "Leonor")).toBe(LEONOR_CIPHERTEXT_HEX);
	});

	it("throws with another KEK", async () => {
		await expect(unwrapDataKey(TEST_WRAPPED_DEK, await getOtherKek())).rejects.toThrow();
	});

	it("throws on a truncated envelope, a bad prefix or an altered value", async () => {
		const kek = await getTestKek();
		const body = TEST_WRAPPED_DEK.slice("dek:v1:".length);
		const alteredLastSymbol = body.endsWith("A") ? "B" : "A";

		await expect(unwrapDataKey(TEST_WRAPPED_DEK.slice(0, -1), kek)).rejects.toThrow();
		await expect(unwrapDataKey(`enc:v1:${body}`, kek)).rejects.toThrow();
		await expect(unwrapDataKey(`dek:v2:${body}`, kek)).rejects.toThrow();
		await expect(unwrapDataKey(`${TEST_WRAPPED_DEK.slice(0, -1)}${alteredLastSymbol}`, kek)).rejects.toThrow();
	});
});

describe("deriveRecoverySecrets (HKDF)", () => {
	it("matches the independent recoveryAuth and recovery wrap vectors", async () => {
		useFixedIv();
		const { recoveryAuth, recoveryKek } = await deriveRecoverySecrets(hexToBytes(TEST_RECOVERY_BYTES_HEX));

		expect(recoveryAuth).toBe(TEST_RECOVERY_AUTH);
		expect(recoveryKek.extractable).toBe(false);
		expect(await wrapDataKey(await importExtractableDataKey(), recoveryKek)).toBe(TEST_WRAPPED_DEK_RECOVERY);
	});

	it("uses other info strings than the account secrets", async () => {
		const recoveryBytes = hexToBytes(TEST_RECOVERY_BYTES_HEX);
		const { recoveryAuth, recoveryKek } = await deriveRecoverySecrets(recoveryBytes);
		const { authKey } = await deriveAccountSecrets(recoveryBytes);

		expect(recoveryAuth).not.toBe(authKey);
		await expect(unwrapDataKey(TEST_WRAPPED_DEK_RECOVERY, await getTestKek())).rejects.toThrow();
		await expect(unwrapDataKey(TEST_WRAPPED_DEK, recoveryKek)).rejects.toThrow();
	});
});

describe("deriveLegacyDataKey", () => {
	it("derives the PBKDF2 key pinned by the existing vectors, extractable", async () => {
		const legacyKey = await deriveLegacyDataKey(TEST_PASSWORD, TEST_SALT_BASE64);

		expect(legacyKey.extractable).toBe(true);
		expect(bytesToHex(new Uint8Array(await crypto.subtle.exportKey("raw", legacyKey)))).toBe(TEST_RAW_KEY_HEX);
		expect(await decryptToText(legacyKey, TEST_IV, hexToBytes(LEONOR_CIPHERTEXT_HEX))).toBe("Leonor");
	});

	it("decrypts what deriveKey encrypted (same password and salt)", async () => {
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const legacyKey = await deriveKey(TEST_PASSWORD, TEST_SALT);
		const ciphertext = new Uint8Array(
			await crypto.subtle.encrypt({ name: "AES-GCM", iv }, legacyKey, new TextEncoder().encode("Conférence")),
		);

		const dek = await deriveLegacyDataKey(TEST_PASSWORD, TEST_SALT_BASE64);

		expect(await decryptToText(dek, iv, ciphertext)).toBe("Conférence");
	});

	it("does not normalise the password (legacy contract, byte-identical to deriveKey)", async () => {
		const composedKey = await deriveLegacyDataKey(COMPOSED_PASSWORD, TEST_SALT_BASE64);
		const decomposedKey = await deriveLegacyDataKey(DECOMPOSED_PASSWORD, TEST_SALT_BASE64);

		expect(await encryptWithFixedIv(decomposedKey, "Leonor")).not.toBe(await encryptWithFixedIv(composedKey, "Leonor"));
		expect(await encryptWithFixedIv(decomposedKey, "Leonor")).toBe(
			await encryptWithFixedIv(await deriveKey(DECOMPOSED_PASSWORD, TEST_SALT), "Leonor"),
		);
	});
});

describe("toNonExtractable", () => {
	it("keeps the same key material without being exportable", async () => {
		const dek = await toNonExtractable(await importExtractableDataKey());

		expect(dek.extractable).toBe(false);
		expect([...dek.usages].sort()).toEqual(["decrypt", "encrypt"]);
		await expect(crypto.subtle.exportKey("raw", dek)).rejects.toThrow();
		expect(await encryptWithFixedIv(dek, "Leonor")).toBe(LEONOR_CIPHERTEXT_HEX);
	});
});

describe("full v2 chain", () => {
	it("password → master → KEK opens the data key it wrapped, a wrong password does not", async () => {
		const kdfSalt = generateKdfSalt();
		const { kek } = await deriveAccountSecrets(await deriveMasterKey(TEST_PASSWORD, kdfSalt, FAST_KDF_PARAMS));
		const wrapped = await wrapDataKey(await importExtractableDataKey(), kek);

		const sameKek = (await deriveAccountSecrets(await deriveMasterKey(TEST_PASSWORD, kdfSalt, FAST_KDF_PARAMS))).kek;
		const wrongKek = (await deriveAccountSecrets(await deriveMasterKey(`${TEST_PASSWORD}!`, kdfSalt, FAST_KDF_PARAMS))).kek;

		expect(await encryptWithFixedIv(await unwrapDataKey(wrapped, sameKek), "Leonor")).toBe(LEONOR_CIPHERTEXT_HEX);
		await expect(unwrapDataKey(wrapped, wrongKek)).rejects.toThrow();
	});
});
