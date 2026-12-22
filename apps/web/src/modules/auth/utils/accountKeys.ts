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
	toNonExtractable,
	unwrapDataKey,
	wrapDataKey,
} from "@/utils";

import { AccountKeysBody } from "../types";

/**
 * Orchestration of the v2 key hierarchy (plan key-management §4.1) for signup, sign in, unlock and upgrade.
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

/**
 * Wraps an extractable data key for a v2 account (new salt, new recovery key). For a legacy account upgrade, `dek` is
 * `deriveLegacyDataKey(password, cryptoSalt)`: the data key stays the current PBKDF2 key (D3), so every existing
 * ciphertext stays readable without any rewrite.
 */
export const createAccountKeysMaterial = async (
	password: string,
	dek: CryptoKey,
	kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<AccountKeysMaterial> => {
	const kdfSalt = generateKdfSalt();
	const { authKey, kek } = await deriveAccountSecretsFromPassword(password, kdfSalt, kdfParams);
	const recoveryKey = generateRecoveryKey();
	const { recoveryAuth, recoveryKek } = await deriveRecoverySecrets(recoveryKey.bytes);
	recoveryKey.bytes.fill(0);

	const wrappedDek = await wrapDataKey(dek, kek);
	const wrappedDekRecovery = await wrapDataKey(dek, recoveryKek);
	await assertWrapsOpenToDataKey(dek, [
		{ kek, wrapped: wrappedDek },
		{ kek: recoveryKek, wrapped: wrappedDekRecovery },
	]);

	return ({
		body: { authKey, kdfParams, kdfSalt, recoveryAuth, wrappedDek, wrappedDekRecovery },
		dataKey: await toNonExtractable(dek),
		recoveryKey: recoveryKey.formatted,
	});
};

/** New account: random data key. */
export const createSignupMaterial = async (password: string, kdfParams?: KdfParams): Promise<AccountKeysMaterial> => (
	createAccountKeysMaterial(password, await generateDataKey(), kdfParams)
);
