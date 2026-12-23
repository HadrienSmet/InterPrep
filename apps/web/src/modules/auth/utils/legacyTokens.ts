import { LOCAL_STORAGE } from "@/utils";

/** Salt of the removed v1 (PBKDF2) key derivation, left behind by old sessions. Raw key: out of `LOCAL_STORAGE` now. */
const LEGACY_CRYPTO_SALT_KEY = "cryptoSalt";

/**
 * Tokens used to be stored in localStorage. They are now useless (the refresh token is an httpOnly cookie and the
 * access token stays in memory) but still readable by any script: delete them. Users signed in before the change
 * have no cookie yet and simply sign in once. The stale v1 salt goes with them.
 */
export const clearLegacyAuthTokens = (): void => {
	localStorage.removeItem(LOCAL_STORAGE.legacyToken);
	localStorage.removeItem(LOCAL_STORAGE.legacyRefresh);
	localStorage.removeItem(LEGACY_CRYPTO_SALT_KEY);
};
