// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
	bytesToHex,
	hexToBytes,
	LEONOR_FIELD_ENVELOPE_V2,
	TEST_ARGON2_PARAMS,
	TEST_PASSWORD,
	TEST_RAW_KEY_HEX,
	TEST_ROW_ID,
} from "@/test/crypto";
import {
	CIPHER_CONTEXTS,
	decryptField,
	DEFAULT_KDF_PARAMS,
	generateDataKey,
	deriveRecoverySecrets,
	encryptField,
	parseRecoveryKey,
	unwrapDataKey,
} from "@/utils";

import {
	createAccountKeysMaterial,
	createPasswordKeys,
	createRecoveryKeys,
	createSignupMaterial,
	deriveAccountSecretsFromPassword,
	deriveRecoverySecretsFromInput,
} from "./accountKeys";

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
		const probe = await encryptField(material.dataKey, "Leonor", CIPHER_CONTEXTS.preparationTitle(TEST_ROW_ID));
		expect(await decryptField(withPassword, probe, CIPHER_CONTEXTS.preparationTitle(TEST_ROW_ID))).toBe("Leonor");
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

describe("createAccountKeysMaterial", () => {
	const importExtractableTestKey = () => (
		crypto.subtle.importKey("raw", hexToBytes(TEST_RAW_KEY_HEX), { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
	);

	it("wraps the given data key itself, so data it encrypted stays readable", async () => {
		const material = await createAccountKeysMaterial(TEST_PASSWORD, await importExtractableTestKey(), TEST_ARGON2_PARAMS);

		const { withPassword, withRecoveryKey } = await openBothWraps(TEST_PASSWORD, material);
		expect(await exportRaw(withPassword)).toBe(TEST_RAW_KEY_HEX);
		expect(await exportRaw(withRecoveryKey)).toBe(TEST_RAW_KEY_HEX);
		expect(await decryptField(material.dataKey, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.preparationTitle(TEST_ROW_ID))).toBe("Leonor");
	});

	it("refuses key derivation parameters outside the accepted bounds before deriving anything", async () => {
		await expect(createAccountKeysMaterial(TEST_PASSWORD, await importExtractableTestKey(), { ...TEST_ARGON2_PARAMS, memoryKiB: 1024 })).rejects.toThrow();
	});
});

describe("createPasswordKeys (password change)", () => {
	const NEW_PASSWORD = "an even longer new passphrase";

	it("wraps the same data key for the new password only, with a fresh salt", async () => {
		const account = await createSignupMaterial(PASSWORD, TEST_ARGON2_PARAMS);
		const { kek: currentKek } = await deriveAccountSecretsFromPassword(PASSWORD, account.body.kdfSalt, account.body.kdfParams);
		const dek = await unwrapDataKey(account.body.wrappedDek, currentKek, true);

		const passwordKeys = await createPasswordKeys(NEW_PASSWORD, dek, TEST_ARGON2_PARAMS);

		expect(passwordKeys.kdfSalt).not.toBe(account.body.kdfSalt);
		expect(passwordKeys.authKey).not.toBe(account.body.authKey);
		expect(passwordKeys.wrappedDek).toMatch(/^dek:v1:[A-Za-z0-9_-]{80}$/);
		const { kek: newKek } = await deriveAccountSecretsFromPassword(NEW_PASSWORD, passwordKeys.kdfSalt, passwordKeys.kdfParams);
		expect(await exportRaw(await unwrapDataKey(passwordKeys.wrappedDek, newKek, true))).toBe(await exportRaw(dek));
		// The previous password does not open the new envelope
		const { kek: oldPasswordWithNewSalt } = await deriveAccountSecretsFromPassword(PASSWORD, passwordKeys.kdfSalt, passwordKeys.kdfParams);
		await expect(unwrapDataKey(passwordKeys.wrappedDek, oldPasswordWithNewSalt)).rejects.toThrow();
		await expect(unwrapDataKey(passwordKeys.wrappedDek, currentKek)).rejects.toThrow();
		expect(JSON.stringify(passwordKeys)).not.toContain(NEW_PASSWORD);
	});
});

describe("createRecoveryKeys (recovery key replacement)", () => {
	it("wraps the data key with a new recovery key, different each time", async () => {
		const dek = await generateDataKey();

		const [first, second] = await Promise.all([createRecoveryKeys(dek), createRecoveryKeys(dek)]);

		expect(first.recoveryKey).not.toBe(second.recoveryKey);
		expect(first.body.recoveryAuth).toMatch(/^[A-Za-z0-9+/]{43}=$/);
		expect(JSON.stringify(first.body)).not.toContain(first.recoveryKey);
		const secrets = await deriveRecoverySecretsFromInput(first.recoveryKey);
		expect(secrets?.recoveryAuth).toBe(first.body.recoveryAuth);
		expect(await exportRaw(await unwrapDataKey(first.body.wrappedDekRecovery, secrets!.recoveryKek, true))).toBe(await exportRaw(dek));
		const otherSecrets = await deriveRecoverySecretsFromInput(second.recoveryKey);
		await expect(unwrapDataKey(first.body.wrappedDekRecovery, otherSecrets!.recoveryKek)).rejects.toThrow();
	});
});

describe("recovery", () => {
	const NEW_PASSWORD = "a passphrase chosen after forgetting";

	it("re-wraps the data key opened by the recovery key for the new password and a new, different recovery key", async () => {
		const account = await createSignupMaterial(PASSWORD, TEST_ARGON2_PARAMS);
		const used = await deriveRecoverySecretsFromInput(account.recoveryKey.toLowerCase().replace(/-/g, " "));
		expect(used?.recoveryAuth).toBe(account.body.recoveryAuth);
		const dek = await unwrapDataKey(account.body.wrappedDekRecovery, used!.recoveryKek, true);

		const recovered = await createAccountKeysMaterial(NEW_PASSWORD, dek, TEST_ARGON2_PARAMS);

		expect(recovered.recoveryKey).not.toBe(account.recoveryKey);
		expect(recovered.body.recoveryAuth).not.toBe(account.body.recoveryAuth);
		const { withPassword, withRecoveryKey } = await openBothWraps(NEW_PASSWORD, recovered);
		const { withPassword: original } = await openBothWraps(PASSWORD, account);
		expect(await exportRaw(withPassword)).toBe(await exportRaw(original));
		expect(await exportRaw(withRecoveryKey)).toBe(await exportRaw(original));
		// The used recovery key does not open the new recovery envelope
		await expect(unwrapDataKey(recovered.body.wrappedDekRecovery, used!.recoveryKek)).rejects.toThrow();
	});

	it("derives nothing from a malformed recovery key", async () => {
		await expect(deriveRecoverySecretsFromInput("not-a-recovery-key")).resolves.toBeNull();
	});
});
