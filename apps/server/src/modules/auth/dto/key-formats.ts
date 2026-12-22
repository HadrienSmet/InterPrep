/** Wire formats of the v2 key management (plan key-management §4.7) */

/** Standard base64 of 32 bytes: authKey, recoveryAuth, currentAuthKey, newRecoveryAuth */
export const SECRET_32_BYTES_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

/** Standard base64 of 16 bytes: kdfSalt */
export const KDF_SALT_PATTERN = /^[A-Za-z0-9+/]{22}==$/;

/** "dek:v1:" + base64url without padding of iv (12) || AES-GCM(raw DEK 32 B) || tag (16) */
export const WRAPPED_DEK_PATTERN = /^dek:v1:[A-Za-z0-9_-]{80}$/;

export const KDF_ALGO_ARGON2ID = "argon2id";

export const KDF_PARAMS_BOUNDS = {
	maxIterations: 10,
	maxMemoryKiB: 1048576,
	maxParallelism: 4,
	minIterations: 2,
	minMemoryKiB: 19456,
	minParallelism: 1,
} as const;
