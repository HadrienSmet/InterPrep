import { LOCAL_STORAGE, setAccessToken } from "@/utils";

import { refreshAccess } from "../services";
import { KdfInfo, SessionUser } from "../types";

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
    storeSessionUser(tokens.user);

    return (tokens.access_token);
};

const toKdfInfo = (user: Pick<SessionUser, "kdfParams" | "kdfSalt" | "kdfVersion">): KdfInfo | null => {
	if (user.kdfVersion === 1) {
		return ({ kdfVersion: 1 });
	}
	if (user.kdfVersion === 2 && typeof user.kdfSalt === "string" && user.kdfParams) {
		return ({ kdfParams: user.kdfParams, kdfSalt: user.kdfSalt, kdfVersion: 2 });
	}

	return (null);
};

/**
 * Stores the non-secret part of `KdfInfo` read back by the lock screen (`readStoredKdfInfo`), with the creation date
 * of the recovery key shown in the settings (`readStoredRecoveryKeyCreatedAt`).
 */
export const storeKdfInfo = (kdfInfo: KdfInfo, recoveryKeyCreatedAt?: string | null): void => {
	localStorage.setItem(LOCAL_STORAGE.kdf, JSON.stringify(recoveryKeyCreatedAt ? { ...kdfInfo, recoveryKeyCreatedAt } : kdfInfo));
};

/**
 * Remembers what the lock screen needs after a reload (none of it is secret). Overwritten by every refresh, so a
 * password changed on another device (new salt / params) is picked up at the next reload (plan key-management D9).
 */
export const storeSessionUser = (user: SessionUser): void => {
	localStorage.setItem(LOCAL_STORAGE.cryptoSalt, user.cryptoSalt);
	localStorage.setItem(LOCAL_STORAGE.userId, user.id);

	const kdfInfo = toKdfInfo(user);
	if (kdfInfo) {
		storeKdfInfo(kdfInfo, user.recoveryKeyCreatedAt);
	} else {
		localStorage.removeItem(LOCAL_STORAGE.kdf);
	}
};

/** `KdfInfo` stored by `storeSessionUser`, or null when missing or malformed. The params are validated before use. */
export const readStoredKdfInfo = (): KdfInfo | null => {
	const stored = localStorage.getItem(LOCAL_STORAGE.kdf);
	if (!stored) {
		return (null);
	}

	try {
		const parsed = JSON.parse(stored) as Partial<SessionUser> | null;
		if (!parsed || (parsed.kdfVersion !== 1 && parsed.kdfVersion !== 2)) {
			return (null);
		}

		return (toKdfInfo({ kdfParams: parsed.kdfParams, kdfSalt: parsed.kdfSalt, kdfVersion: parsed.kdfVersion }));
	} catch {
		return (null);
	}
};

/** Creation date (ISO) of the recovery key stored with the `KdfInfo`, or null (legacy account, missing, malformed). */
export const readStoredRecoveryKeyCreatedAt = (): string | null => {
	try {
		const parsed = JSON.parse(localStorage.getItem(LOCAL_STORAGE.kdf) ?? "null") as Partial<SessionUser> | null;

		return (typeof parsed?.recoveryKeyCreatedAt === "string" ? parsed.recoveryKeyCreatedAt : null);
	} catch {
		return (null);
	}
};
