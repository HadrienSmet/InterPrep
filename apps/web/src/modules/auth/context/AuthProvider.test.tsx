import { StrictMode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import {
    hexToBytes,
    LEONOR_CIPHERTEXT_HEX,
    TEST_ARGON2_PARAMS,
    TEST_IV,
    TEST_PASSWORD,
    TEST_SALT_BASE64,
} from "@/test/crypto";
import { decryptField, deriveRecoverySecrets, encryptField, generateDataKey, getAccessToken, LOCAL_STORAGE, parseRecoveryKey, setAccessToken, unwrapDataKey } from "@/utils";

import { UnlockLayout } from "../components";
import {
    changePassword as callChangePassword,
    completeRecovery as callCompleteRecovery,
    logout as callLogout,
    prelogin as callPrelogin,
    replaceRecoveryKey as callReplaceRecoveryKey,
    signin as callSignin,
    signup as callSignup,
    startRecovery as callStartRecovery,
    unlock as callUnlock,
    unlockLegacy as callUnlockLegacy,
    upgrade as callUpgrade,
} from "../services";
import { AuthTokens, SessionUser } from "../types";
import { AccountKeysMaterial, createAccountKeysMaterial, deriveAccountSecretsFromPassword, readStoredKdfInfo, refreshAccessToken } from "../utils";

import { useAuth } from "./AuthContext";
import { AuthProvider } from "./AuthProvider";

vi.mock("../services", () => ({
    changePassword: vi.fn(),
    completeRecovery: vi.fn(),
    logout: vi.fn(),
    prelogin: vi.fn(),
    replaceRecoveryKey: vi.fn(),
    signin: vi.fn(),
    signup: vi.fn(),
    startRecovery: vi.fn(),
    unlock: vi.fn(),
    unlockLegacy: vi.fn(),
    upgrade: vi.fn(),
}));
vi.mock("../utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../utils")>(),
    refreshAccessToken: vi.fn(),
}));

const callLogoutMock = vi.mocked(callLogout);
const callPreloginMock = vi.mocked(callPrelogin);
const callSigninMock = vi.mocked(callSignin);
const callSignupMock = vi.mocked(callSignup);
const callUnlockMock = vi.mocked(callUnlock);
const callUnlockLegacyMock = vi.mocked(callUnlockLegacy);
const callUpgradeMock = vi.mocked(callUpgrade);
const callChangePasswordMock = vi.mocked(callChangePassword);
const callCompleteRecoveryMock = vi.mocked(callCompleteRecovery);
const callReplaceRecoveryKeyMock = vi.mocked(callReplaceRecoveryKey);
const callStartRecoveryMock = vi.mocked(callStartRecovery);
const refreshMock = vi.mocked(refreshAccessToken);
const serviceMocks = [
    callChangePasswordMock,
    callCompleteRecoveryMock,
    callLogoutMock,
    callPreloginMock,
    callReplaceRecoveryKeyMock,
    callSigninMock,
    callSignupMock,
    callStartRecoveryMock,
    callUnlockMock,
    callUnlockLegacyMock,
    callUpgradeMock,
];

const EMAIL = "interpreter@mail.com";
const DERIVATION_TIMEOUT = { timeout: 15000 };

type AuthValue = ReturnType<typeof useAuth>;
/** Latest context value, so tests can call the actions and use the key directly. */
let auth: AuthValue;

const AuthStatus = () => {
    auth = useAuth();
    const { isAuthenticated, isLocked, isReady, pendingRecoveryKey, signout, unlock, userKey } = auth;

    return (
        <div>
            <p>{isReady ? "ready" : "checking"}</p>
            <p>{isAuthenticated ? "authenticated" : "anonymous"}</p>
            <p>{isLocked ? "locked" : "unlocked"}</p>
            <p>{userKey ? "has key" : "no key"}</p>
            <p>{pendingRecoveryKey ? `recovery key (${pendingRecoveryKey.reason})` : "no recovery key"}</p>
            <button onClick={() => unlock(TEST_PASSWORD)}>unlock</button>
            <button onClick={signout}>signout</button>
        </div>
    );
};
const renderAuth = () => render(<AuthProvider><AuthStatus /></AuthProvider>);

/** What a previous visit leaves in localStorage (the refresh token itself is an httpOnly cookie, invisible here). */
const storeSession = (kdfInfo: object = { kdfVersion: 1 }) => {
    localStorage.setItem(LOCAL_STORAGE.userId, "user-1");
    localStorage.setItem(LOCAL_STORAGE.cryptoSalt, TEST_SALT_BASE64);
    localStorage.setItem(LOCAL_STORAGE.kdf, JSON.stringify(kdfInfo));
    localStorage.setItem(LOCAL_STORAGE.workspace, "workspace-1");
    localStorage.setItem(LOCAL_STORAGE.coloPanel, "panel-1");
};

const makeTokens = (user: Partial<SessionUser> = {}): AuthTokens => ({
    access_token: "access",
    user: { cryptoSalt: TEST_SALT_BASE64, email: EMAIL, id: "user-1", kdfVersion: 1, ...user },
});
const failedCall = (code: string, statusCode: number) => ({ message: JSON.stringify({ message: code, statusCode }), success: false as const });

/** A v2 account as the server stores it: fast Argon2id parameters, a random data key. */
const makeV2Account = async (): Promise<AccountKeysMaterial> => (
    createAccountKeysMaterial(TEST_PASSWORD, await generateDataKey(), TEST_ARGON2_PARAMS)
);
const v2KdfInfo = (account: AccountKeysMaterial) => ({ kdfParams: account.body.kdfParams, kdfSalt: account.body.kdfSalt, kdfVersion: 2 as const });

/** The password must never appear in what the services were asked to send, except where explicitly allowed. */
const sentBodies = (mocks = serviceMocks) => mocks.flatMap((mock) => mock.mock.calls.map((call) => JSON.stringify(call)));

const expectKeyDecrypts = async (key: CryptoKey | null, encryptedBy: CryptoKey) => {
    expect(key).not.toBeNull();
    expect(await decryptField(key!, await encryptField(encryptedBy, "Leonor"))).toBe("Leonor");
};

describe("AuthProvider", () => {
    beforeEach(() => {
        for (const mock of serviceMocks) mock.mockReset();
        callLogoutMock.mockResolvedValue({ success: true, data: null });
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
            for (const key of ["userId", "cryptoSalt", "kdf", "workspace", "coloPanel"] as const) {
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

    describe("sign in", () => {
        const renderAnonymous = async () => {
            refreshMock.mockResolvedValue(null);
            renderAuth();
            await screen.findByText("ready");
        };

        it("v2 account: proves the password with authKey only and unwraps the data key", async () => {
            const account = await makeV2Account();
            callPreloginMock.mockResolvedValue({ success: true, data: v2KdfInfo(account) });
            callSigninMock.mockResolvedValue({ success: true, data: makeTokens({ ...v2KdfInfo(account), wrappedDek: account.body.wrappedDek }) });
            await renderAnonymous();

            await expect(auth.signin(EMAIL, TEST_PASSWORD)).resolves.toEqual({ success: true });

            expect(await screen.findByText("has key")).toBeInTheDocument();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
            expect(screen.getByText("no recovery key")).toBeInTheDocument();
            expect(callSigninMock).toHaveBeenCalledWith({ authKey: account.body.authKey, email: EMAIL });
            for (const body of sentBodies()) expect(body).not.toContain(TEST_PASSWORD);
            expect(callUpgradeMock).not.toHaveBeenCalled();
            expect(getAccessToken()).toBe("access");
            expect(readStoredKdfInfo()).toEqual(v2KdfInfo(account));
            await expectKeyDecrypts(auth.userKey, account.dataKey);
        });

        it("v2 account: maps a wrong password to the server error and stays signed out", async () => {
            const account = await makeV2Account();
            callPreloginMock.mockResolvedValue({ success: true, data: v2KdfInfo(account) });
            callSigninMock.mockResolvedValue(failedCall("wrong_credentials", 403));
            await renderAnonymous();

            await expect(auth.signin(EMAIL, "not the password")).resolves.toEqual({ message: "wrong_credentials", success: false });

            expect(screen.getByText("anonymous")).toBeInTheDocument();
            expect(getAccessToken()).toBeNull();
        });

        it("refuses weak key derivation parameters from the server instead of sending a cheap authKey", async () => {
            vi.spyOn(console, "error").mockImplementation(() => undefined);
            callPreloginMock.mockResolvedValue({
                success: true,
                data: { kdfParams: { ...TEST_ARGON2_PARAMS, memoryKiB: 8, iterations: 1 }, kdfSalt: TEST_SALT_BASE64, kdfVersion: 2 },
            });
            await renderAnonymous();

            await expect(auth.signin(EMAIL, TEST_PASSWORD)).resolves.toEqual({ message: "unknown", success: false });

            expect(callSigninMock).not.toHaveBeenCalled();
            expect(screen.getByText("anonymous")).toBeInTheDocument();
        });

        it("legacy account: signs in with the password, then upgrades it with v2 material around the same data key", async () => {
            callPreloginMock.mockResolvedValue({ success: true, data: { kdfVersion: 1 } });
            callSigninMock.mockResolvedValue({ success: true, data: makeTokens() });
            callUpgradeMock.mockResolvedValue({ success: true, data: { kdfVersion: 2 } });
            await renderAnonymous();

            await expect(auth.signin(EMAIL, TEST_PASSWORD)).resolves.toEqual({ success: true });

            expect(await screen.findByText("recovery key (upgrade)")).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
            expect(callSigninMock).toHaveBeenCalledWith({ email: EMAIL, password: TEST_PASSWORD });
            expect(callUpgradeMock).toHaveBeenCalledTimes(1);
            const upgradeBody = callUpgradeMock.mock.calls[0][0];
            expect(upgradeBody).toMatchObject({ kdfParams: { algo: "argon2id" }, password: TEST_PASSWORD });
            // The wrapped keys open, with the password and with the recovery key, to the legacy key
            const { kek } = await deriveAccountSecretsFromPassword(TEST_PASSWORD, upgradeBody.kdfSalt, upgradeBody.kdfParams);
            const { recoveryKek } = await deriveRecoverySecrets(parseRecoveryKey(auth.pendingRecoveryKey!.formatted)!);
            for (const key of [await unwrapDataKey(upgradeBody.wrappedDek, kek), await unwrapDataKey(upgradeBody.wrappedDekRecovery, recoveryKek), auth.userKey!]) {
                const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: TEST_IV }, key, hexToBytes(LEONOR_CIPHERTEXT_HEX));
                expect(new TextDecoder().decode(plaintext)).toBe("Leonor");
            }
            // The lock screen uses the v2 keys from now on (the session user still says v1 until the next refresh)
            expect(readStoredKdfInfo()).toEqual({ kdfParams: upgradeBody.kdfParams, kdfSalt: upgradeBody.kdfSalt, kdfVersion: 2 });
            // The password only went to signin and upgrade
            const otherMocks = serviceMocks.filter((mock) => mock !== callSigninMock && mock !== callUpgradeMock);
            for (const body of sentBodies(otherMocks)) expect(body).not.toContain(TEST_PASSWORD);
        }, 20000);

        it("legacy account: a failed upgrade is logged without secret and the session goes on with the legacy key", async () => {
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
            callPreloginMock.mockResolvedValue({ success: true, data: { kdfVersion: 1 } });
            callSigninMock.mockResolvedValue({ success: true, data: makeTokens() });
            callUpgradeMock.mockResolvedValue(failedCall("already_upgraded", 409));
            await renderAnonymous();

            await expect(auth.signin(EMAIL, TEST_PASSWORD)).resolves.toEqual({ success: true });

            expect(await screen.findByText("has key")).toBeInTheDocument();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
            expect(screen.getByText("no recovery key")).toBeInTheDocument();
            const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: TEST_IV }, auth.userKey!, hexToBytes(LEONOR_CIPHERTEXT_HEX));
            expect(new TextDecoder().decode(plaintext)).toBe("Leonor");
            expect(readStoredKdfInfo()).toEqual({ kdfVersion: 1 });
            expect(consoleError).toHaveBeenCalledWith("Account upgrade failed: already_upgraded");
            for (const args of consoleError.mock.calls) expect(JSON.stringify(args)).not.toContain(TEST_PASSWORD);
        }, 20000);

        it("shows a generic error when prelogin fails", async () => {
            callPreloginMock.mockResolvedValue({ message: "<html>502</html>", success: false });
            await renderAnonymous();

            await expect(auth.signin(EMAIL, TEST_PASSWORD)).resolves.toEqual({ message: "unknown", success: false });
            expect(callSigninMock).not.toHaveBeenCalled();
        });
    });

    describe("sign up", () => {
        const PASSWORD = "a long enough passphrase";

        it("creates a v2 account without sending the password, unlocks and asks to save the recovery key", async () => {
            refreshMock.mockResolvedValue(null);
            callSignupMock.mockImplementation(async (body) => ({ success: true, data: makeTokens({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2, wrappedDek: body.wrappedDek }) }));
            renderAuth();
            await screen.findByText("ready");

            await expect(auth.signup(EMAIL, PASSWORD)).resolves.toEqual({ success: true });

            expect(await screen.findByText("recovery key (signup)")).toBeInTheDocument();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
            const body = callSignupMock.mock.calls[0][0];
            expect(body.email).toBe(EMAIL);
            for (const sent of sentBodies()) {
                expect(sent).not.toContain(PASSWORD);
                expect(sent).not.toContain(auth.pendingRecoveryKey!.formatted);
            }
            const { kek } = await deriveAccountSecretsFromPassword(PASSWORD, body.kdfSalt, body.kdfParams);
            await expectKeyDecrypts(auth.userKey, await unwrapDataKey(body.wrappedDek, kek));
            expect(readStoredKdfInfo()).toEqual({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2 });
        }, 20000);

        it("acknowledging the recovery key forgets it", async () => {
            refreshMock.mockResolvedValue(null);
            callSignupMock.mockImplementation(async (body) => ({ success: true, data: makeTokens({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2 }) }));
            renderAuth();
            await screen.findByText("ready");
            await auth.signup(EMAIL, PASSWORD);
            await screen.findByText("recovery key (signup)");

            auth.acknowledgeRecoveryKey();

            expect(await screen.findByText("no recovery key")).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
        }, 20000);

        it.each([
            ["password_too_short", "short pass"],
            ["password_is_email", EMAIL.toUpperCase()],
        ])("refuses a password breaking the policy (%s) before deriving anything", async (code, password) => {
            refreshMock.mockResolvedValue(null);
            renderAuth();
            await screen.findByText("ready");

            await expect(auth.signup(EMAIL, password)).resolves.toEqual({ message: code, success: false });
            expect(callSignupMock).not.toHaveBeenCalled();
        });

        it("maps an email already used to its error code and stays signed out", async () => {
            refreshMock.mockResolvedValue(null);
            callSignupMock.mockResolvedValue(failedCall("already_exists", 403));
            renderAuth();
            await screen.findByText("ready");

            await expect(auth.signup(EMAIL, PASSWORD)).resolves.toEqual({ message: "already_exists", success: false });
            expect(screen.getByText("anonymous")).toBeInTheDocument();
            expect(screen.getByText("no recovery key")).toBeInTheDocument();
        }, 20000);
    });

    describe("unlock", () => {
        const renderLockedSession = async (kdfInfo?: object) => {
            storeSession(kdfInfo);
            refreshMock.mockResolvedValue("new-access");
            renderAuth();
            await screen.findByText("locked");
        };

        it("legacy account: unlocks, then upgrades the account with v2 material around the same key", async () => {
            await renderLockedSession();
            callUnlockLegacyMock.mockResolvedValue({ success: true, data: { isPasswordValid: true } });
            callUpgradeMock.mockResolvedValue({ success: true, data: { kdfVersion: 2 } });

            await expect(auth.unlock(TEST_PASSWORD)).resolves.toBe(true);

            expect(await screen.findByText("recovery key (upgrade)")).toBeInTheDocument();
            expect(screen.getByText("unlocked")).toBeInTheDocument();
            expect(callUpgradeMock).toHaveBeenCalledTimes(1);
            const upgradeBody = callUpgradeMock.mock.calls[0][0];
            expect(upgradeBody).toMatchObject({ kdfParams: { algo: "argon2id" }, password: TEST_PASSWORD });
            const { kek } = await deriveAccountSecretsFromPassword(TEST_PASSWORD, upgradeBody.kdfSalt, upgradeBody.kdfParams);
            for (const key of [await unwrapDataKey(upgradeBody.wrappedDek, kek), auth.userKey!]) {
                const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: TEST_IV }, key, hexToBytes(LEONOR_CIPHERTEXT_HEX));
                expect(new TextDecoder().decode(plaintext)).toBe("Leonor");
            }
            // The next unlock (after a reload) is a v2 one
            expect(readStoredKdfInfo()).toEqual({ kdfParams: upgradeBody.kdfParams, kdfSalt: upgradeBody.kdfSalt, kdfVersion: 2 });
        }, 20000);

        it("legacy account: a failed upgrade at unlock still unlocks with the legacy key", async () => {
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
            await renderLockedSession();
            callUnlockLegacyMock.mockResolvedValue({ success: true, data: { isPasswordValid: true } });
            callUpgradeMock.mockResolvedValue(failedCall("Injected failure", 500));

            await expect(auth.unlock(TEST_PASSWORD)).resolves.toBe(true);

            expect(await screen.findByText("unlocked")).toBeInTheDocument();
            expect(screen.getByText("no recovery key")).toBeInTheDocument();
            const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: TEST_IV }, auth.userKey!, hexToBytes(LEONOR_CIPHERTEXT_HEX));
            expect(new TextDecoder().decode(plaintext)).toBe("Leonor");
            expect(readStoredKdfInfo()).toEqual({ kdfVersion: 1 });
            for (const args of consoleError.mock.calls) expect(JSON.stringify(args)).not.toContain(TEST_PASSWORD);
        }, 20000);

        it("legacy account: derives the key and unlocks the session when the server accepts the password", async () => {
            const user = userEvent.setup();
            await renderLockedSession();
            callUnlockLegacyMock.mockResolvedValue({ success: true, data: { isPasswordValid: true } });
            callUpgradeMock.mockResolvedValue(failedCall("already_upgraded", 409));
            vi.spyOn(console, "error").mockImplementation(() => undefined);

            await user.click(screen.getByRole("button", { name: "unlock" }));

            expect(await screen.findByText("unlocked", {}, DERIVATION_TIMEOUT)).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
            expect(callUnlockLegacyMock).toHaveBeenCalledWith({ password: TEST_PASSWORD, userId: "user-1" });
            expect(callUnlockMock).not.toHaveBeenCalled();
        });

        it("legacy account: stays locked without deriving a key when the password is rejected", async () => {
            const user = userEvent.setup();
            await renderLockedSession();
            callUnlockLegacyMock.mockResolvedValue({ success: false, message: "Internal server error" });

            await user.click(screen.getByRole("button", { name: "unlock" }));

            await waitFor(() => expect(callUnlockLegacyMock).toHaveBeenCalled());
            expect(screen.getByText("locked")).toBeInTheDocument();
            expect(screen.getByText("no key")).toBeInTheDocument();
        });

        it("v2 account: sends the authKey only and unwraps the data key", async () => {
            const account = await makeV2Account();
            await renderLockedSession(v2KdfInfo(account));
            callUnlockMock.mockResolvedValue({ success: true, data: { wrappedDek: account.body.wrappedDek } });

            await expect(auth.unlock(TEST_PASSWORD)).resolves.toBe(true);

            expect(await screen.findByText("unlocked")).toBeInTheDocument();
            expect(callUnlockMock).toHaveBeenCalledWith({ authKey: account.body.authKey });
            expect(callUnlockLegacyMock).not.toHaveBeenCalled();
            for (const body of sentBodies()) expect(body).not.toContain(TEST_PASSWORD);
            await expectKeyDecrypts(auth.userKey, account.dataKey);
        });

        it("never falls back to sending the password when the key derivation info is missing", async () => {
            await renderLockedSession();
            localStorage.removeItem(LOCAL_STORAGE.kdf);

            await expect(auth.unlock(TEST_PASSWORD)).resolves.toBe(false);

            expect(callUnlockLegacyMock).not.toHaveBeenCalled();
            expect(callUnlockMock).not.toHaveBeenCalled();
        });

        it("v2 account: a wrong password signs the user out from the lock screen", async () => {
            const user = userEvent.setup();
            const account = await makeV2Account();
            storeSession(v2KdfInfo(account));
            refreshMock.mockResolvedValue("new-access");
            callUnlockMock.mockResolvedValue(failedCall("wrong_credentials", 400));
            const portalRoot = document.createElement("div");
            portalRoot.id = "portals";
            document.body.appendChild(portalRoot);
            render(
                <I18nextProvider i18n={i18n}>
                    <MemoryRouter initialEntries={["/en"]}>
                        <Routes>
                            <Route
                                path="/:locale/*"
                                element={(
                                    <AuthProvider>
                                        <UnlockLayout />
                                        <AuthStatus />
                                    </AuthProvider>
                                )}
                            />
                        </Routes>
                    </MemoryRouter>
                </I18nextProvider>,
            );
            await screen.findByText("locked");

            await user.type(screen.getByPlaceholderText("********"), "not the password{Enter}");

            expect(await screen.findByText("anonymous", {}, DERIVATION_TIMEOUT)).toBeInTheDocument();
            expect(callUnlockMock).toHaveBeenCalledTimes(1);
            expect(callLogoutMock).toHaveBeenCalledTimes(1);
            for (const body of sentBodies()) expect(body).not.toContain("not the password");
        });
    });

    describe("password change and recovery key replacement (settings)", () => {
        const NEW_PASSWORD = "a brand new long passphrase";
        const CREATED_AT = "2026-12-23T09:30:00.000Z";

        /** A v2 session unlocked with TEST_PASSWORD, as the settings page sees it. */
        const renderUnlockedSession = async () => {
            const account = await makeV2Account();
            storeSession(v2KdfInfo(account));
            refreshMock.mockResolvedValue("new-access");
            renderAuth();
            await screen.findByText("locked");
            callUnlockMock.mockResolvedValue({ success: true, data: { wrappedDek: account.body.wrappedDek } });
            await auth.unlock(TEST_PASSWORD);
            await screen.findByText("unlocked");
            // getUserEmail cannot decode the fake access token of these tests
            vi.spyOn(console, "error").mockImplementation(() => undefined);

            return (account);
        };

        it("a wrong current password is an error: nothing sent to /auth/password and the session goes on", async () => {
            const account = await renderUnlockedSession();
            callUnlockMock.mockResolvedValue(failedCall("wrong_credentials", 400));

            await expect(auth.changePassword("not the password", NEW_PASSWORD)).resolves.toEqual({ message: "wrong_credentials", success: false });

            expect(callChangePasswordMock).not.toHaveBeenCalled();
            expect(callLogoutMock).not.toHaveBeenCalled();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
            expect(readStoredKdfInfo()).toEqual(v2KdfInfo(account));
            for (const body of sentBodies()) {
                expect(body).not.toContain("not the password");
                expect(body).not.toContain(NEW_PASSWORD);
            }
        });

        it("refuses a new password breaking the policy before deriving anything", async () => {
            await renderUnlockedSession();
            callUnlockMock.mockClear();

            await expect(auth.changePassword(TEST_PASSWORD, "too short")).resolves.toEqual({ message: "password_too_short", success: false });

            expect(callUnlockMock).not.toHaveBeenCalled();
            expect(callChangePasswordMock).not.toHaveBeenCalled();
        });

        it("re-wraps the same data key for the new password, without sending either password, and caches the new KDF info", async () => {
            const account = await renderUnlockedSession();
            callChangePasswordMock.mockImplementation(async (body) => ({
                success: true,
                data: { ...makeTokens({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2, recoveryKeyCreatedAt: CREATED_AT }), access_token: "rotated-access" },
            }));

            await expect(auth.changePassword(TEST_PASSWORD, NEW_PASSWORD)).resolves.toEqual({ success: true });

            const body = callChangePasswordMock.mock.calls[0][0];
            expect(body.currentAuthKey).toBe(account.body.authKey);
            expect(body.kdfSalt).not.toBe(account.body.kdfSalt);
            const { kek } = await deriveAccountSecretsFromPassword(NEW_PASSWORD, body.kdfSalt, body.kdfParams);
            await expectKeyDecrypts(await unwrapDataKey(body.wrappedDek, kek), account.dataKey);
            // The session key is unchanged and the next unlock (after a reload) derives with the new salt
            await expectKeyDecrypts(auth.userKey, account.dataKey);
            expect(readStoredKdfInfo()).toEqual({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2 });
            expect(getAccessToken()).toBe("rotated-access");
            for (const sent of sentBodies()) {
                expect(sent).not.toContain(TEST_PASSWORD);
                expect(sent).not.toContain(NEW_PASSWORD);
            }
        }, 20000);

        it("replaces the recovery key and asks to save the new one", async () => {
            const account = await renderUnlockedSession();
            callReplaceRecoveryKeyMock.mockResolvedValue({ success: true, data: { recoveryKeyCreatedAt: CREATED_AT } });

            await expect(auth.replaceRecoveryKey(TEST_PASSWORD)).resolves.toEqual({ success: true });

            expect(await screen.findByText("recovery key (replacement)")).toBeInTheDocument();
            expect(auth.recoveryKeyCreatedAt).toBe(CREATED_AT);
            const body = callReplaceRecoveryKeyMock.mock.calls[0][0];
            expect(body.authKey).toBe(account.body.authKey);
            expect(body.recoveryAuth).not.toBe(account.body.recoveryAuth);
            const { recoveryKek } = await deriveRecoverySecrets(parseRecoveryKey(auth.pendingRecoveryKey!.formatted)!);
            await expectKeyDecrypts(await unwrapDataKey(body.wrappedDekRecovery, recoveryKek), account.dataKey);
            for (const sent of sentBodies()) {
                expect(sent).not.toContain(TEST_PASSWORD);
                expect(sent).not.toContain(auth.pendingRecoveryKey!.formatted);
            }
        });

        it("never sends the password of a legacy account to replace its keys", async () => {
            storeSession();
            refreshMock.mockResolvedValue("new-access");
            renderAuth();
            await screen.findByText("locked");

            await expect(auth.replaceRecoveryKey(TEST_PASSWORD)).resolves.toEqual({ message: "account_not_upgraded", success: false });

            expect(callUnlockLegacyMock).not.toHaveBeenCalled();
            expect(callUnlockMock).not.toHaveBeenCalled();
        });
    });

    describe("recovery", () => {
        const NEW_PASSWORD = "a passphrase chosen after forgetting";

        const renderAnonymous = async () => {
            refreshMock.mockResolvedValue(null);
            renderAuth();
            await screen.findByText("ready");
        };

        it("opens the data key with the recovery key, sets the new password, signs in and shows a new recovery key", async () => {
            const account = await makeV2Account();
            callStartRecoveryMock.mockResolvedValue({ success: true, data: { wrappedDekRecovery: account.body.wrappedDekRecovery } });
            callCompleteRecoveryMock.mockImplementation(async (body) => ({
                success: true,
                data: makeTokens({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2, recoveryKeyCreatedAt: "2026-12-23T09:30:00.000Z", wrappedDek: body.wrappedDek }),
            }));
            await renderAnonymous();

            await expect(auth.recover(EMAIL, account.recoveryKey.toLowerCase(), NEW_PASSWORD)).resolves.toEqual({ success: true });

            expect(await screen.findByText("recovery key (recovery)")).toBeInTheDocument();
            expect(screen.getByText("authenticated")).toBeInTheDocument();
            expect(screen.getByText("has key")).toBeInTheDocument();
            await expectKeyDecrypts(auth.userKey, account.dataKey);
            expect(callStartRecoveryMock).toHaveBeenCalledWith({ email: EMAIL, recoveryAuth: account.body.recoveryAuth });
            const body = callCompleteRecoveryMock.mock.calls[0][0];
            expect(body.recoveryAuth).toBe(account.body.recoveryAuth);
            expect(body.newRecoveryAuth).not.toBe(account.body.recoveryAuth);
            expect(auth.pendingRecoveryKey!.formatted).not.toBe(account.recoveryKey);
            const { kek } = await deriveAccountSecretsFromPassword(NEW_PASSWORD, body.kdfSalt, body.kdfParams);
            await expectKeyDecrypts(await unwrapDataKey(body.wrappedDek, kek), account.dataKey);
            const { recoveryKek } = await deriveRecoverySecrets(parseRecoveryKey(auth.pendingRecoveryKey!.formatted)!);
            await expectKeyDecrypts(await unwrapDataKey(body.newWrappedDekRecovery, recoveryKek), account.dataKey);
            expect(readStoredKdfInfo()).toEqual({ kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, kdfVersion: 2 });
            expect(auth.recoveryKeyCreatedAt).toBe("2026-12-23T09:30:00.000Z");
            for (const sent of sentBodies()) {
                expect(sent).not.toContain(NEW_PASSWORD);
                expect(sent).not.toContain(account.recoveryKey);
                expect(sent).not.toContain(auth.pendingRecoveryKey!.formatted);
            }
        }, 20000);

        it("maps a refused recovery key to recovery_failed and stays signed out", async () => {
            const account = await makeV2Account();
            callStartRecoveryMock.mockResolvedValue(failedCall("recovery_failed", 403));
            await renderAnonymous();

            await expect(auth.recover(EMAIL, account.recoveryKey, NEW_PASSWORD)).resolves.toEqual({ message: "recovery_failed", success: false });

            expect(callCompleteRecoveryMock).not.toHaveBeenCalled();
            expect(screen.getByText("anonymous")).toBeInTheDocument();
            expect(screen.getByText("no recovery key")).toBeInTheDocument();
        });

        it("sends nothing for a malformed recovery key", async () => {
            await renderAnonymous();

            await expect(auth.recover(EMAIL, "ABCD-1234", NEW_PASSWORD)).resolves.toEqual({ message: "invalid_recovery_key", success: false });

            expect(callStartRecoveryMock).not.toHaveBeenCalled();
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
        expect(localStorage.getItem(LOCAL_STORAGE.kdf)).toBeNull();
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
        callUnlockLegacyMock.mockResolvedValue({ success: true, data: { isPasswordValid: true } });
        callUpgradeMock.mockResolvedValue(failedCall("already_upgraded", 409));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        renderAuth();
        await screen.findByText("locked");
        await user.click(screen.getByRole("button", { name: "unlock" }));
        expect(await screen.findByText("has key", {}, DERIVATION_TIMEOUT)).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "signout" }));

        expect(screen.getByText("no key")).toBeInTheDocument();
        expect(screen.getByText("unlocked")).toBeInTheDocument();
    });

    it("throws an explicit error when useAuth is used outside AuthProvider", () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        expect(() => render(<AuthStatus />)).toThrow("useAuth, AuthProvider not init yet");
    });
});
