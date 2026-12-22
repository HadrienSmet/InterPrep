import {
	AccountSecrets,
	decryptField,
	DEFAULT_KDF_PARAMS,
	deriveAccountSecrets,
	deriveMasterKey,
	deriveRecoverySecrets,
	encryptField,
	generateDataKey,
	generateKdfSalt,
	generateRecoveryKey,
	KdfParams,
	parseRecoveryKey,
	RecoverySecrets,
	toNonExtractable,
	unwrapDataKey,
	wrapDataKey,
} from "@/utils";

import { AccountKeysBody } from "../types";

/**
 * Orchestration of the v2 key hierarchy (plan key-management §4.1) for signup, sign in, unlock, upgrade, password
 * change, recovery key replacement and recovery.
 * Nothing here talks to the server: the auth provider sends `body` and keeps `dataKey` in memory.
 */
export type AccountKeysMaterial = {
	readonly body: AccountKeysBody;
	/** Non-extractable copy of the data key, the session's `userKey` */
	readonly dataKey: CryptoKey;
	/** Formatted recovery key, shown once to the user and never sent */
	readonly recoveryKey: string;
};

/** Password → Argon2id → HKDF: `authKey` (sent) and KEK (kept). Throws on parameters outside the accepted bounds. */
export const deriveAccountSecretsFromPassword = async (
	password: string,
	kdfSalt: string,
	kdfParams: KdfParams,
): Promise<AccountSecrets> => {
	const master = await deriveMasterKey(password, kdfSalt, kdfParams);
	try {
		return (await deriveAccountSecrets(master));
	} finally {
		master.fill(0);
	}
};

const PROBE_TEXT = "leonor/key-check";

/**
 * Data loss guard: the wrapped keys about to be stored must open, with their KEK, to a key that decrypts what `dek`
 * encrypts. Throws otherwise, so nothing is sent.
 */
const assertWrapsOpenToDataKey = async (dek: CryptoKey, wraps: Array<{ kek: CryptoKey; wrapped: string; }>) => {
	const probe = await encryptField(dek, PROBE_TEXT);

	for (const { kek, wrapped } of wraps) {
		const unwrapped = await unwrapDataKey(wrapped, kek);
		if (await decryptField(unwrapped, probe) !== PROBE_TEXT) {
			throw new Error("Wrapped data key check failed");
		}
	}
};

/** What the server stores for the password: the data key wrapped by the password's KEK, and how to derive it. */
export type PasswordKeysBody = Pick<AccountKeysBody, "authKey" | "kdfParams" | "kdfSalt" | "wrappedDek">;
/** What the server stores for the recovery key: the data key wrapped by the recovery KEK. */
export type RecoveryKeysBody = Pick<AccountKeysBody, "recoveryAuth" | "wrappedDekRecovery">;
export type RecoveryKeysMaterial = {
	readonly body: RecoveryKeysBody;
	/** Formatted recovery key, shown once to the user and never sent */
	readonly recoveryKey: string;
};

/**
 * Wraps an extractable data key with a new password (fresh salt). Used for signup, upgrade, password change and
 * recovery: the data key itself never changes, so no ciphertext has to be rewritten.
 */
export const createPasswordKeys = async (
	password: string,
	dek: CryptoKey,
	kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<PasswordKeysBody> => {
	const kdfSalt = generateKdfSalt();
	const { authKey, kek } = await deriveAccountSecretsFromPassword(password, kdfSalt, kdfParams);
	const wrappedDek = await wrapDataKey(dek, kek);
	await assertWrapsOpenToDataKey(dek, [{ kek, wrapped: wrappedDek }]);

	return ({ authKey, kdfParams, kdfSalt, wrappedDek });
};

/** Wraps an extractable data key with a new random recovery key. */
export const createRecoveryKeys = async (dek: CryptoKey): Promise<RecoveryKeysMaterial> => {
	const recoveryKey = generateRecoveryKey();
	const { recoveryAuth, recoveryKek } = await deriveRecoverySecrets(recoveryKey.bytes);
	recoveryKey.bytes.fill(0);

	const wrappedDekRecovery = await wrapDataKey(dek, recoveryKek);
	await assertWrapsOpenToDataKey(dek, [{ kek: recoveryKek, wrapped: wrappedDekRecovery }]);

	return ({ body: { recoveryAuth, wrappedDekRecovery }, recoveryKey: recoveryKey.formatted });
};

/**
 * Wraps an extractable data key for a v2 account (new salt, new recovery key). For a legacy account upgrade, `dek` is
 * `deriveLegacyDataKey(password, cryptoSalt)`: the data key stays the current PBKDF2 key (D3), so every existing
 * ciphertext stays readable without any rewrite. For a recovery, `dek` is the key opened with the recovery key.
 */
export const createAccountKeysMaterial = async (
	password: string,
	dek: CryptoKey,
	kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<AccountKeysMaterial> => {
	const passwordKeys = await createPasswordKeys(password, dek, kdfParams);
	const recoveryKeys = await createRecoveryKeys(dek);

	return ({
		body: { ...passwordKeys, ...recoveryKeys.body },
		dataKey: await toNonExtractable(dek),
		recoveryKey: recoveryKeys.recoveryKey,
	});
};

/**
 * Recovery key typed by the user → `recoveryAuth` (sent to `recovery/start` and `recovery/complete`) and the recovery
 * KEK (kept). Null when the input is not a well-formed recovery key, so nothing is sent.
 */
export const deriveRecoverySecretsFromInput = async (recoveryKeyInput: string): Promise<RecoverySecrets | null> => {
	const recoveryBytes = parseRecoveryKey(recoveryKeyInput);
	if (!recoveryBytes) {
		return (null);
	}

	try {
		return (await deriveRecoverySecrets(recoveryBytes));
	} finally {
		recoveryBytes.fill(0);
	}
};

/** New account: random data key. */
export const createSignupMaterial = async (password: string, kdfParams?: KdfParams): Promise<AccountKeysMaterial> => (
	createAccountKeysMaterial(password, await generateDataKey(), kdfParams)
);
