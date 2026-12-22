import { PropsWithChildren, useEffect, useRef, useState } from "react";

import {
    checkPasswordPolicy,
    deriveLegacyDataKey,
    handleError,
    LOCAL_STORAGE,
    setAccessToken,
    toNonExtractable,
    UNKNOWN_ERROR_CODE,
    unwrapDataKey,
} from "@/utils";

import {
    logout as callLogout,
    prelogin as callPrelogin,
    signin as callSignin,
    signup as callSignup,
    unlock as callUnlock,
    unlockLegacy as callUnlockLegacy,
    upgrade as callUpgrade,
} from "../services";
import { AuthTokens, KdfInfo } from "../types";
import {
    AccountKeysMaterial,
    clearLegacyAuthTokens,
    createAccountKeysMaterial,
    createSignupMaterial,
    deriveAccountSecretsFromPassword,
    readStoredKdfInfo,
    refreshAccessToken,
    storeKdfInfo,
    storeSessionUser,
} from "../utils";

import { AuthContext, AuthOutcome, PendingRecoveryKey } from "./AuthContext";

const SUCCESS: AuthOutcome = { success: true };
const failure = (message: string): AuthOutcome => ({ message, success: false });

/** Error logs of the auth flows carry the error message only: never a password, a key or a request body. */
const getErrorMessage = (error: unknown): string => (error instanceof Error ? error.message : "unknown error");

export const AuthProvider = ({ children }: PropsWithChildren) => {
    const [isAuthenticated, setIsAuthenticated] = useState(false);
    const [isReady, setIsReady] = useState(false);
    const [pendingRecoveryKey, setPendingRecoveryKey] = useState<PendingRecoveryKey | null>(null);
    const [userKey, setUserKey] = useState<CryptoKey | null>(null);
    // Guards the start-up check so it runs once, even when StrictMode mounts effects twice.
    const hasStartedCheckRef = useRef(false);

    // Derived during render: there is never a render where the user is authenticated, unlocked and without key.
    const isLocked = isAuthenticated && userKey === null;

    const startSession = (tokens: AuthTokens, key: CryptoKey) => {
        setAccessToken(tokens.access_token);
        storeSessionUser(tokens.user);
        setUserKey(key);
        setIsAuthenticated(true);
    };

    /** Forgets the session in this tab only (no server call). */
    const clearSession = () => {
        setIsAuthenticated(false);
        setUserKey(null);
        setPendingRecoveryKey(null);
        setAccessToken(null);
        clearLegacyAuthTokens();
        localStorage.removeItem(LOCAL_STORAGE.cryptoSalt);
        localStorage.removeItem(LOCAL_STORAGE.kdf);
        localStorage.removeItem(LOCAL_STORAGE.userId);
		localStorage.removeItem(LOCAL_STORAGE.workspace);
		localStorage.removeItem(LOCAL_STORAGE.coloPanel);
    };
    const signout = () => {
        clearSession();
        // Revokes the refresh token and expires its cookie. Best effort: the local session is already gone.
        callLogout().catch(() => undefined);
    };

    /** Runs a sign in / sign up flow: an unexpected error (crypto, network) ends any half-open session. */
    const runAuthFlow = async (flow: (onServerSession: () => void) => Promise<AuthOutcome>): Promise<AuthOutcome> => {
        let hasServerSession = false;
        try {
            return (await flow(() => {
                hasServerSession = true;
            }));
        } catch (error) {
            console.error(`Authentication failed: ${getErrorMessage(error)}`);
            clearSession();
            if (hasServerSession) {
                callLogout().catch(() => undefined);
            }

            return (failure(UNKNOWN_ERROR_CODE));
        }
    };

    const signinV2 = (email: string, password: string, kdfInfo: Extract<KdfInfo, { kdfVersion: 2 }>) => runAuthFlow(async (onServerSession) => {
        const { authKey, kek } = await deriveAccountSecretsFromPassword(password, kdfInfo.kdfSalt, kdfInfo.kdfParams);
        const response = await callSignin({ authKey, email });
        if (!response.success) {
            return (failure(handleError(response.message)));
        }

        onServerSession();
        const { wrappedDek } = response.data.user;
        if (!wrappedDek) {
            throw new Error("The sign in answer has no wrapped data key");
        }

        startSession(response.data, await unwrapDataKey(wrappedDek, kek));

        return (SUCCESS);
    });

    /**
     * Wraps the legacy data key for a v2 account and sends it. Returns the new material, or null if the upgrade
     * failed: the session goes on with the legacy key and the upgrade is tried again at the next sign in.
     */
    const upgradeLegacyAccount = async (password: string, legacyDataKey: CryptoKey): Promise<AccountKeysMaterial | null> => {
        try {
            const material = await createAccountKeysMaterial(password, legacyDataKey);
            const response = await callUpgrade({ password, ...material.body });
            if (!response.success) {
                console.error(`Account upgrade failed: ${handleError(response.message)}`);
                return (null);
            }

            return (material);
        } catch (error) {
            console.error(`Account upgrade failed: ${getErrorMessage(error)}`);
            return (null);
        }
    };

    /**
     * Shared tail of the legacy sign in and unlock: tries the upgrade, returns the session key (the same key either
     * way) and `rememberUpgrade`, to call once the session user is stored (it would overwrite the v2 KDF info).
     */
    const upgradeWithLegacyKey = async (password: string, legacyDataKey: CryptoKey) => {
        const upgrade = await upgradeLegacyAccount(password, legacyDataKey);

        return ({
            dataKey: upgrade?.dataKey ?? await toNonExtractable(legacyDataKey),
            rememberUpgrade: () => {
                if (!upgrade) {
                    return;
                }
                // The session user still says v1 until the next refresh: the lock screen must already use the v2 keys
                storeKdfInfo({ kdfParams: upgrade.body.kdfParams, kdfSalt: upgrade.body.kdfSalt, kdfVersion: 2 });
                setPendingRecoveryKey({ formatted: upgrade.recoveryKey, reason: "upgrade" });
            },
        });
    };

    const signinLegacy = (email: string, password: string) => runAuthFlow(async (onServerSession) => {
        const response = await callSignin({ email, password });
        if (!response.success) {
            return (failure(handleError(response.message)));
        }

        onServerSession();
        const tokens = response.data;
        // Extractable, only to wrap it at the upgrade: the session keeps a non-extractable copy
        const legacyDataKey = await deriveLegacyDataKey(password, tokens.user.cryptoSalt);
        // The upgrade needs the access token
        setAccessToken(tokens.access_token);
        const { dataKey, rememberUpgrade } = await upgradeWithLegacyKey(password, legacyDataKey);

        startSession(tokens, dataKey);
        rememberUpgrade();

        return (SUCCESS);
    });

    const signin = async (email: string, password: string): Promise<AuthOutcome> => {
        const kdfInfo = await callPrelogin({ email }).catch(() => null);
        if (!kdfInfo) {
            return (failure(UNKNOWN_ERROR_CODE));
        }
        if (!kdfInfo.success) {
            return (failure(handleError(kdfInfo.message)));
        }

        return (kdfInfo.data.kdfVersion === 2
            ? signinV2(email, password, kdfInfo.data)
            : signinLegacy(email, password)
        );
    };

    const signup = async (email: string, password: string): Promise<AuthOutcome> => {
        const policyError = checkPasswordPolicy(password, email);
        if (policyError) {
            return (failure(policyError));
        }

        return (runAuthFlow(async () => {
            const material = await createSignupMaterial(password);
            const response = await callSignup({ email, ...material.body });
            if (!response.success) {
                return (failure(handleError(response.message)));
            }

            startSession(response.data, material.dataKey);
            setPendingRecoveryKey({ formatted: material.recoveryKey, reason: "signup" });

            return (SUCCESS);
        }));
    };

    const unlockLegacy = async (password: string) => {
        const userId = localStorage.getItem(LOCAL_STORAGE.userId);
        if (!userId) {
            throw new Error("No user id stored");
        }

        const response = await callUnlockLegacy({ password, userId });
        const isPasswordValid = response.success
            ? response.data.isPasswordValid
            : false;
        if (isPasswordValid) {
            const cryptoSalt = localStorage.getItem(LOCAL_STORAGE.cryptoSalt);
            if (!cryptoSalt) throw new Error("No crypto salt stored");

            // Same derivation as `deriveKey` (bit-identical), extractable only to wrap it: the account is upgraded here
            // too, so a legacy account that is only ever unlocked after reloads migrates as well
            const legacyDataKey = await deriveLegacyDataKey(password, cryptoSalt);
            const { dataKey, rememberUpgrade } = await upgradeWithLegacyKey(password, legacyDataKey);

            setUserKey(dataKey);
            rememberUpgrade();
        }

        return (isPasswordValid);
    };

    const unlock = async (password: string) => {
        // Written at sign in and by every refresh: never guess the version, a v2 account must never get the password
        const kdfInfo = readStoredKdfInfo();
        if (!kdfInfo) {
            return (false);
        }
        if (kdfInfo.kdfVersion === 1) {
            return (unlockLegacy(password));
        }

        try {
            const { authKey, kek } = await deriveAccountSecretsFromPassword(password, kdfInfo.kdfSalt, kdfInfo.kdfParams);
            const response = await callUnlock({ authKey });
            if (!response.success) {
                return (false);
            }

            setUserKey(await unwrapDataKey(response.data.wrappedDek, kek));

            return (true);
        } catch (error) {
            console.error(`Unlock failed: ${getErrorMessage(error)}`);
            return (false);
        }
    };

    const acknowledgeRecoveryKey = () => setPendingRecoveryKey(null);

    useEffect(() => {
        // After a reload the access token (memory only) is gone: get a new one with the refresh token cookie.
        // The AES key is gone too, so an authenticated session starts locked (UnlockLayout).
        const checkToken = async () => {
            clearLegacyAuthTokens();

            const newToken = await refreshAccessToken().catch(() => null);
            if (newToken) {
                setIsAuthenticated(true);
            } else {
                // Local only: a failed refresh must not revoke a session another tab may have just rotated
                clearSession();
            }

            setIsReady(true);
        };

        if (!hasStartedCheckRef.current) {
            hasStartedCheckRef.current = true;
            checkToken();
        }
    }, []);

    const value = {
        acknowledgeRecoveryKey,
        isAuthenticated,
        isLocked,
        isReady,
        pendingRecoveryKey,
        signin,
        signout,
        signup,
        unlock,
        userKey,
    };

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};
