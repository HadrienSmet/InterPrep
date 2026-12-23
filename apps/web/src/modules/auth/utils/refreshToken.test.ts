import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAccessToken, LOCAL_STORAGE, setAccessToken } from "@/utils";

import { refreshAccess } from "../services";
import { AuthTokens } from "../types";

import { readStoredKdfInfo, readStoredRecoveryKeyCreatedAt, REFRESH_LOCK_NAME, refreshAccessToken, storeSessionUser } from "./refreshToken";

vi.mock("../services", () => ({
    refreshAccess: vi.fn(),
}));

const KDF_PARAMS = { algo: "argon2id", iterations: 3, memoryKiB: 65536, parallelism: 1 } as const;
const KDF_SALT = "AAECAwQFBgcICQoLDA0ODw==";
const TOKENS: AuthTokens = {
    access_token: "new-access",
    user: { email: "interpreter@mail.com", id: "user-1", kdfParams: KDF_PARAMS, kdfSalt: KDF_SALT, kdfVersion: 2 },
};

describe("refreshAccessToken", () => {
    const refreshAccessMock = vi.mocked(refreshAccess);

    beforeEach(() => {
        refreshAccessMock.mockReset();
        setAccessToken(null);
    });

    it("asks the API without sending any token itself: the refresh token is the httpOnly cookie", async () => {
        refreshAccessMock.mockResolvedValue({ success: true, data: TOKENS });

        await refreshAccessToken();

        expect(refreshAccessMock).toHaveBeenCalledWith();
    });

    it("keeps the new access token in memory only, stores the user id, and returns the token", async () => {
        refreshAccessMock.mockResolvedValue({ success: true, data: TOKENS });

        const token = await refreshAccessToken();

        expect(token).toBe("new-access");
        expect(getAccessToken()).toBe("new-access");
        expect(localStorage.getItem(LOCAL_STORAGE.userId)).toBe("user-1");
        const storedValues = Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index) ?? ""));
        expect(storedValues).not.toContain("new-access");
    });

    it("returns null and forgets the in-memory access token when the API rejects the cookie", async () => {
        setAccessToken("expired");
        refreshAccessMock.mockResolvedValue({ success: false, message: "Unauthorized" });

        const token = await refreshAccessToken();

        expect(token).toBeNull();
        expect(getAccessToken()).toBeNull();
    });

    it("returns null when a successful body carries no access token", async () => {
        refreshAccessMock.mockResolvedValue({ success: true, data: null as unknown as AuthTokens });

        await expect(refreshAccessToken()).resolves.toBeNull();
    });

    it("shares one request between concurrent callers, since the server rotates the refresh token", async () => {
        refreshAccessMock.mockResolvedValue({ success: true, data: TOKENS });

        const tokens = await Promise.all([refreshAccessToken(), refreshAccessToken()]);

        expect(tokens).toEqual(["new-access", "new-access"]);
        expect(refreshAccessMock).toHaveBeenCalledTimes(1);
    });

    it("starts a new request once the previous one has settled", async () => {
        refreshAccessMock.mockResolvedValue({ success: true, data: TOKENS });

        await refreshAccessToken();
        await refreshAccessToken();

        expect(refreshAccessMock).toHaveBeenCalledTimes(2);
    });

    it("serialises refreshes across tabs with the Web Locks API when available", async () => {
        const request = vi.fn(async (_name: string, callback: () => Promise<unknown>) => callback());
        vi.stubGlobal("navigator", { ...navigator, locks: { request } });
        refreshAccessMock.mockResolvedValue({ success: true, data: TOKENS });

        const token = await refreshAccessToken();

        expect(request).toHaveBeenCalledWith(REFRESH_LOCK_NAME, expect.any(Function));
        expect(refreshAccessMock).toHaveBeenCalledTimes(1);
        expect(token).toBe("new-access");
    });

    it("caches the key derivation info of a v2 account sent by every refresh, overwriting the previous one", async () => {
        localStorage.setItem(LOCAL_STORAGE.kdf, JSON.stringify({ kdfParams: KDF_PARAMS, kdfSalt: "b2xkIHNhbHQ=", kdfVersion: 2 }));
        refreshAccessMock.mockResolvedValue({
            success: true,
            data: { ...TOKENS, user: { ...TOKENS.user, recoveryKeyCreatedAt: "2026-12-22T10:00:00.000Z" } },
        });

        await refreshAccessToken();

        expect(readStoredKdfInfo()).toEqual({ kdfParams: KDF_PARAMS, kdfSalt: KDF_SALT, kdfVersion: 2 });
        // Shown in the settings after a reload
        expect(readStoredRecoveryKeyCreatedAt()).toBe("2026-12-22T10:00:00.000Z");
    });
});

describe("stored key derivation info", () => {
    it("stores the session user without anything under the removed v1 salt key", () => {
        storeSessionUser({ ...TOKENS.user, cryptoSalt: "c2FsdA==" } as AuthTokens["user"]);

        expect(readStoredKdfInfo()).toEqual({ kdfParams: KDF_PARAMS, kdfSalt: KDF_SALT, kdfVersion: 2 });
        expect(readStoredRecoveryKeyCreatedAt()).toBeNull();
        expect(localStorage.getItem("cryptoSalt")).toBeNull();
    });

    it("forgets the cached info of a session user that is not v2", () => {
        storeSessionUser(TOKENS.user);

        storeSessionUser({ email: TOKENS.user.email, id: TOKENS.user.id, kdfVersion: 1 });

        expect(localStorage.getItem(LOCAL_STORAGE.kdf)).toBeNull();
    });

    it("forgets the cached info when a v2 user comes without salt or params", () => {
        storeSessionUser(TOKENS.user);

        storeSessionUser({ email: TOKENS.user.email, id: TOKENS.user.id, kdfVersion: 2 });

        expect(localStorage.getItem(LOCAL_STORAGE.kdf)).toBeNull();
        expect(readStoredKdfInfo()).toBeNull();
    });

    it.each([
        ["nothing stored", null],
        ["invalid JSON", "{not json"],
        ["a v1 entry left by an old session", JSON.stringify({ kdfVersion: 1 })],
        ["an unknown version", JSON.stringify({ kdfVersion: 3 })],
        ["a v2 entry without salt", JSON.stringify({ kdfParams: KDF_PARAMS, kdfVersion: 2 })],
    ])("reads null for %s", (_label, stored) => {
        if (stored !== null) localStorage.setItem(LOCAL_STORAGE.kdf, stored);

        expect(readStoredKdfInfo()).toBeNull();
    });
});
