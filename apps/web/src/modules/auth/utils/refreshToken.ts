import { LOCAL_STORAGE, setAccessToken } from "@/utils";

import { refreshAccess } from "../services";

/** Web Locks name serialising refreshes across the tabs of this origin (they share the refresh token cookie). */
export const REFRESH_LOCK_NAME = "leonor-auth-refresh";

/**
 * The server rotates the refresh token on every refresh, so two concurrent refreshes with the same token make
 * the second one fail (and sign the user out). Concurrent callers of this tab share the same in-flight request,
 * and other tabs wait for it through the Web Locks API (when available), so they send the rotated cookie.
 */
let pendingRefresh: Promise<string | null> | null = null;

export const refreshAccessToken = (): Promise<string | null> => {
    pendingRefresh ??= requestNewAccessToken().finally(() => {
        pendingRefresh = null;
    });

    return (pendingRefresh);
};

const requestRefreshAcrossTabs = async (): ReturnType<typeof refreshAccess> => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) {
        return (refreshAccess());
    }

    return (await locks.request(REFRESH_LOCK_NAME, () => refreshAccess()));
};

const requestNewAccessToken = async (): Promise<string | null> => {
    const response = await requestRefreshAcrossTabs();

    if (!response.success || !response.data?.access_token) {
        setAccessToken(null);
        return (null);
    }

    const tokens = response.data;

    setAccessToken(tokens.access_token);
    localStorage.setItem(LOCAL_STORAGE.cryptoSalt, tokens.user.cryptoSalt);
    localStorage.setItem(LOCAL_STORAGE.userId, tokens.user.id);

    return (tokens.access_token);
};
