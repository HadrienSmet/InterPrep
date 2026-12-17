import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAccessToken, LOCAL_STORAGE, setAccessToken } from "@/utils";

import { refreshAccess } from "../services";
import { AuthTokens } from "../types";

import { REFRESH_LOCK_NAME, refreshAccessToken } from "./refreshToken";

vi.mock("../services", () => ({
    refreshAccess: vi.fn(),
}));

const TOKENS: AuthTokens = {
    access_token: "new-access",
    user: { cryptoSalt: "c2FsdA==", email: "interpreter@mail.com", id: "user-1" },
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

    it("keeps the new access token in memory only, stores the salt and user id, and returns the token", async () => {
        refreshAccessMock.mockResolvedValue({ success: true, data: TOKENS });

        const token = await refreshAccessToken();

        expect(token).toBe("new-access");
        expect(getAccessToken()).toBe("new-access");
        expect(localStorage.getItem(LOCAL_STORAGE.cryptoSalt)).toBe("c2FsdA==");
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
});
