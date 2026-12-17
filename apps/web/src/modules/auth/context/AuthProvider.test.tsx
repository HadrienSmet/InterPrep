import { StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_PASSWORD, TEST_SALT_BASE64 } from "@/test/crypto";
import { getAccessToken, LOCAL_STORAGE, setAccessToken } from "@/utils";

import { logout as callLogout, unlock as callUnlock } from "../services";
import { refreshAccessToken } from "../utils";

import { useAuth } from "./AuthContext";
import { AuthProvider } from "./AuthProvider";

vi.mock("../services", () => ({
    logout: vi.fn(),
    unlock: vi.fn(),
}));
vi.mock("../utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../utils")>(),
    refreshAccessToken: vi.fn(),
}));

const callLogoutMock = vi.mocked(callLogout);
const callUnlockMock = vi.mocked(callUnlock);
const refreshMock = vi.mocked(refreshAccessToken);

const AuthStatus = () => {
    const { isAuthenticated, isLocked, isReady, signout, unlock, userKey } = useAuth();

    return (
        <div>
            <p>{isReady ? "ready" : "checking"}</p>
            <p>{isAuthenticated ? "authenticated" : "anonymous"}</p>
            <p>{isLocked ? "locked" : "unlocked"}</p>
            <p>{userKey ? "has key" : "no key"}</p>
            <button onClick={() => unlock(TEST_PASSWORD)}>unlock</button>
            <button onClick={signout}>signout</button>
        </div>
    );
};
const renderAuth = () => render(<AuthProvider><AuthStatus /></AuthProvider>);

/** What a previous visit leaves in localStorage (the refresh token itself is an httpOnly cookie, invisible here). */
const storeSession = () => {
    localStorage.setItem(LOCAL_STORAGE.userId, "user-1");
    localStorage.setItem(LOCAL_STORAGE.cryptoSalt, TEST_SALT_BASE64);
    localStorage.setItem(LOCAL_STORAGE.workspace, "workspace-1");
    localStorage.setItem(LOCAL_STORAGE.coloPanel, "panel-1");
};

describe("AuthProvider", () => {
    beforeEach(() => {
        callLogoutMock.mockReset();
        callLogoutMock.mockResolvedValue({ success: true, data: null });
        callUnlockMock.mockReset();
        refreshMock.mockReset();
        setAccessToken(null);
    });

    describe("session check on start", () => {
        it("authenticates through the refresh token cookie but keeps the session locked until the key is derived", async () => {
            storeSession();
            refreshMock.mockResolvedValue("new-access");

            renderAuth();

            expect(await screen.findByText("locked")).toBeInTheDocument();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
            expect(screen.getByText("ready")).toBeInTheDocument();
            expect(refreshMock).toHaveBeenCalledTimes(1);
        });

        it("never renders an authenticated, unlocked session without key", async () => {
            storeSession();
            refreshMock.mockResolvedValue("new-access");
            const renders: Array<{ isAuthenticated: boolean; isLocked: boolean; hasKey: boolean }> = [];
            const RenderRecorder = () => {
                const { isAuthenticated, isLocked, userKey } = useAuth();
                renders.push({ isAuthenticated, isLocked, hasKey: userKey !== null });

                return (null);
            };

            render(<AuthProvider><RenderRecorder /></AuthProvider>);

            await waitFor(() => expect(renders.at(-1)?.isAuthenticated).toBe(true));
            expect(renders.filter((state) => state.isAuthenticated && !state.isLocked && !state.hasKey)).toEqual([]);
        });

        it("checks the session only once under StrictMode", async () => {
            storeSession();
            refreshMock.mockResolvedValue("new-access");

            render(<StrictMode><AuthProvider><AuthStatus /></AuthProvider></StrictMode>);

            expect(await screen.findByText("ready")).toBeInTheDocument();
            expect(refreshMock).toHaveBeenCalledTimes(1);
        });

        it("signs out locally, without revoking anything on the server, when the cookie cannot be refreshed", async () => {
            storeSession();
            refreshMock.mockResolvedValue(null);

            renderAuth();

            expect(await screen.findByText("ready")).toBeInTheDocument();
            expect(screen.getByText("anonymous")).toBeInTheDocument();
            for (const key of ["userId", "cryptoSalt", "workspace", "coloPanel"] as const) {
                expect(localStorage.getItem(LOCAL_STORAGE[key])).toBeNull();
            }
            // Another tab may have just rotated the cookie: a logout here would end its session
            expect(callLogoutMock).not.toHaveBeenCalled();
        });

        it("treats a network error during the start-up refresh as signed out", async () => {
            refreshMock.mockRejectedValue(new TypeError("Failed to fetch"));

            renderAuth();

            expect(await screen.findByText("ready")).toBeInTheDocument();
            expect(screen.getByText("anonymous")).toBeInTheDocument();
        });

        it("deletes tokens left in localStorage by previous versions, whatever the refresh outcome", async () => {
            localStorage.setItem(LOCAL_STORAGE.legacyToken, "old-access");
            localStorage.setItem(LOCAL_STORAGE.legacyRefresh, "old-refresh");
            refreshMock.mockResolvedValue("new-access");

            renderAuth();
            await screen.findByText("ready");

            expect(localStorage.getItem("authToken")).toBeNull();
            expect(localStorage.getItem("authRefresh")).toBeNull();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
        });

        it("keeps the theme preference on sign out", async () => {
            localStorage.setItem(LOCAL_STORAGE.theme, "dark");
            refreshMock.mockResolvedValue(null);

            renderAuth();
            await screen.findByText("ready");

            expect(localStorage.getItem(LOCAL_STORAGE.theme)).toBe("dark");
        });
    });

    describe("unlock", () => {
        const renderLockedSession = async () => {
            storeSession();
            refreshMock.mockResolvedValue("new-access");
            renderAuth();
            await screen.findByText("locked");
        };

        it("derives the key and unlocks the session when the server accepts the password", async () => {
            const user = userEvent.setup();
            await renderLockedSession();
            callUnlockMock.mockResolvedValue({ success: true, data: { isPasswordValid: true } });

            await user.click(screen.getByRole("button", { name: "unlock" }));

            expect(await screen.findByText("unlocked", {}, { timeout: 15000 })).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
            expect(callUnlockMock).toHaveBeenCalledWith({ password: TEST_PASSWORD, userId: "user-1" });
        });

        it("stays locked without deriving a key when the password is rejected", async () => {
            const user = userEvent.setup();
            await renderLockedSession();
            callUnlockMock.mockResolvedValue({ success: false, message: "Internal server error" });

            await user.click(screen.getByRole("button", { name: "unlock" }));

            await waitFor(() => expect(callUnlockMock).toHaveBeenCalled());
            expect(screen.getByText("locked")).toBeInTheDocument();
            expect(screen.getByText("no key")).toBeInTheDocument();
        });
    });

    it("forgets the authentication and the in-memory access token on sign out, and revokes the cookie on the server", async () => {
        const user = userEvent.setup();
        storeSession();
        refreshMock.mockImplementation(async () => {
            setAccessToken("new-access");
            return ("new-access");
        });
        renderAuth();
        await screen.findByText("authenticated");
        expect(getAccessToken()).toBe("new-access");

        await user.click(screen.getByRole("button", { name: "signout" }));

        expect(screen.getByText("anonymous")).toBeInTheDocument();
        expect(getAccessToken()).toBeNull();
        expect(localStorage.getItem(LOCAL_STORAGE.userId)).toBeNull();
        expect(callLogoutMock).toHaveBeenCalledTimes(1);
    });

    it("still signs out locally when the logout request fails", async () => {
        const user = userEvent.setup();
        storeSession();
        refreshMock.mockResolvedValue("new-access");
        callLogoutMock.mockRejectedValue(new TypeError("Failed to fetch"));
        renderAuth();
        await screen.findByText("authenticated");

        await user.click(screen.getByRole("button", { name: "signout" }));

        expect(screen.getByText("anonymous")).toBeInTheDocument();
    });

    it("forgets the derived key on sign out", async () => {
        const user = userEvent.setup();
        storeSession();
        refreshMock.mockResolvedValue("new-access");
        callUnlockMock.mockResolvedValue({ success: true, data: { isPasswordValid: true } });
        renderAuth();
        await screen.findByText("locked");
        await user.click(screen.getByRole("button", { name: "unlock" }));
        expect(await screen.findByText("has key", {}, { timeout: 15000 })).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "signout" }));

        expect(screen.getByText("no key")).toBeInTheDocument();
        expect(screen.getByText("unlocked")).toBeInTheDocument();
    });

    it("throws an explicit error when useAuth is used outside AuthProvider", () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        expect(() => render(<AuthStatus />)).toThrow("useAuth, AuthProvider not init yet");
    });
});
