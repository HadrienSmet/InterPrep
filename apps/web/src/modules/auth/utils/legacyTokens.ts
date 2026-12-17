import { LOCAL_STORAGE } from "@/utils";

/**
 * Tokens used to be stored in localStorage. They are now useless (the refresh token is an httpOnly cookie and the
 * access token stays in memory) but still readable by any script: delete them. Users signed in before the change
 * have no cookie yet and simply sign in once.
 */
export const clearLegacyAuthTokens = (): void => {
	localStorage.removeItem(LOCAL_STORAGE.legacyToken);
	localStorage.removeItem(LOCAL_STORAGE.legacyRefresh);
};
