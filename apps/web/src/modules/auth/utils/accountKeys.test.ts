// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
	bytesToHex,
	hexToBytes,
	LEONOR_CIPHERTEXT_HEX,
	TEST_ARGON2_PARAMS,
	TEST_IV,
	TEST_PASSWORD,
	TEST_RAW_KEY_HEX,
	TEST_SALT_BASE64,
} from "@/test/crypto";
import {
	decryptField,
	DEFAULT_KDF_PARAMS,
	deriveLegacyDataKey,
	deriveRecoverySecrets,
	encryptField,
	parseRecoveryKey,
	unwrapDataKey,
} from "@/utils";

import { createAccountKeysMaterial, createSignupMaterial, deriveAccountSecretsFromPassword } from "./accountKeys";

const PASSWORD = "a long enough passphrase";

const exportRaw = async (key: CryptoKey) => bytesToHex(new Uint8Array(await crypto.subtle.exportKey("raw", key)));

/** Opens both wrapped keys of a material the way sign in and recovery will, as extractable keys to compare them. */
const openBothWraps = async (password: string, material: Awaited<ReturnType<typeof createSignupMaterial>>) => {
	const { kek } = await deriveAccountSecretsFromPassword(password, material.body.kdfSalt, material.body.kdfParams);
	const recoveryBytes = parseRecoveryKey(material.recoveryKey);
	if (!recoveryBytes) throw new Error("Unreadable recovery key");
	const { recoveryKek } = await deriveRecoverySecrets(recoveryBytes);

	return ({
		withPassword: await unwrapDataKey(material.body.wrappedDek, kek, true),
		withRecoveryKey: await unwrapDataKey(material.body.wrappedDekRecovery, recoveryKek, true),
	});
};

describe("createSignupMaterial", () => {
	it("wraps one data key that opens with the password KEK and with the recovery KEK", async () => {
		const material = await createSignupMaterial(PASSWORD, TEST_ARGON2_PARAMS);

		const { withPassword, withRecoveryKey } = await openBothWraps(PASSWORD, material);

		expect(await exportRaw(withPassword)).toBe(await exportRaw(withRecoveryKey));
		// The in-memory key is the same data key, but cannot be exported
		const probe = await encryptField(material.dataKey, "Leonor");
		expect(await decryptField(withPassword, probe)).toBe("Leonor");
		expect(material.dataKey.extractable).toBe(false);
	});

	it("sends only values matching the API formats, and never the password or the recovery key", async () => {
		const material = await createSignupMaterial(PASSWORD, TEST_ARGON2_PARAMS);
		const { body } = material;

		expect(body.authKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
		expect(body.recoveryAuth).toMatch(/^[A-Za-z0-9+/]{43}=$/);
		expect(body.kdfSalt).toMatch(/^[A-Za-z0-9+/]{22}==$/);
		expect(body.wrappedDek).toMatch(/^dek:v1:[A-Za-z0-9_-]{80}$/);
		expect(body.wrappedDekRecovery).toMatch(/^dek:v1:[A-Za-z0-9_-]{80}$/);
		expect(body.kdfParams).toEqual(TEST_ARGON2_PARAMS);
		const serialised = JSON.stringify(body);
		expect(serialised).not.toContain(PASSWORD);
		expect(serialised).not.toContain(material.recoveryKey);
		expect(material.recoveryKey).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{2}$/);
	});

	it("uses the default Argon2id parameters, a fresh salt and a fresh data key each time", async () => {
		const [first, second] = await Promise.all([createSignupMaterial(PASSWORD), createSignupMaterial(PASSWORD)]);

		expect(first.body.kdfParams).toEqual(DEFAULT_KDF_PARAMS);
		expect(first.body.kdfSalt).not.toBe(second.body.kdfSalt);
		expect(first.recoveryKey).not.toBe(second.recoveryKey);
		const firstKeys = await openBothWraps(PASSWORD, first);
		const secondKeys = await openBothWraps(PASSWORD, second);
		expect(await exportRaw(firstKeys.withPassword)).not.toBe(await exportRaw(secondKeys.withPassword));
	});
});

describe("createAccountKeysMaterial (legacy account upgrade)", () => {
	it("keeps the legacy data key, so data encrypted by deriveKey stays readable", async () => {
		const legacyKey = await deriveLegacyDataKey(TEST_PASSWORD, TEST_SALT_BASE64);

		const material = await createAccountKeysMaterial(TEST_PASSWORD, legacyKey, TEST_ARGON2_PARAMS);

		const { withPassword, withRecoveryKey } = await openBothWraps(TEST_PASSWORD, material);
		expect(await exportRaw(withPassword)).toBe(TEST_RAW_KEY_HEX);
		expect(await exportRaw(withRecoveryKey)).toBe(TEST_RAW_KEY_HEX);
		const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: TEST_IV }, material.dataKey, hexToBytes(LEONOR_CIPHERTEXT_HEX));
		expect(new TextDecoder().decode(plaintext)).toBe("Leonor");
	});

	it("refuses key derivation parameters outside the accepted bounds before deriving anything", async () => {
		const legacyKey = await deriveLegacyDataKey(TEST_PASSWORD, TEST_SALT_BASE64);

		await expect(createAccountKeysMaterial(TEST_PASSWORD, legacyKey, { ...TEST_ARGON2_PARAMS, memoryKiB: 1024 })).rejects.toThrow();
	});
});
