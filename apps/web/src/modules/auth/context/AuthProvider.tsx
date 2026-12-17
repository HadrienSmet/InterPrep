import { PropsWithChildren, useEffect, useRef, useState } from "react";

import { base64ToUint8Array, deriveKey, LOCAL_STORAGE, setAccessToken } from "@/utils";

import { logout as callLogout, unlock as callUnlock } from "../services";
import { clearLegacyAuthTokens, refreshAccessToken } from "../utils";

import { AuthContext } from "./AuthContext";

export const AuthProvider = ({ children }: PropsWithChildren) => {
    const [isAuthenticated, setIsAuthenticated] = useState(false);
    const [isReady, setIsReady] = useState(false);
    const [userKey, setUserKey] = useState<CryptoKey | null>(null);
    // Guards the start-up check so it runs once, even when StrictMode mounts effects twice.
    const hasStartedCheckRef = useRef(false);

    // Derived during render: there is never a render where the user is authenticated, unlocked and without key.
    const isLocked = isAuthenticated && userKey === null;
    const unlock = async (password: string) => {
        const userId = localStorage.getItem(LOCAL_STORAGE.userId);
        if (!userId) {
            throw new Error("No user id stored");
        }

        const response = await callUnlock({ password, userId });
        const isPasswordValid = response.success
            ? response.data.isPasswordValid
            : false;
        if (isPasswordValid) {
            const cryptoSalt = localStorage.getItem(LOCAL_STORAGE.cryptoSalt);
            if (!cryptoSalt) throw new Error("No crypto salt stored");

            const saltBytes = base64ToUint8Array(cryptoSalt);
            const key = await deriveKey(password, saltBytes);

            setUserKey(key);
        }

        return (isPasswordValid);
    };

    const signin = async (password: string) => {
        await unlock(password);
        setIsAuthenticated(true);
    };
    /** Forgets the session in this tab only (no server call). */
    const clearSession = () => {
        setIsAuthenticated(false);
        setUserKey(null);
        setAccessToken(null);
        clearLegacyAuthTokens();
        localStorage.removeItem(LOCAL_STORAGE.cryptoSalt);
        localStorage.removeItem(LOCAL_STORAGE.userId);
		localStorage.removeItem(LOCAL_STORAGE.workspace);
		localStorage.removeItem(LOCAL_STORAGE.coloPanel);
    };
    const signout = () => {
        clearSession();
        // Revokes the refresh token and expires its cookie. Best effort: the local session is already gone.
        callLogout().catch(() => undefined);
    };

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
        isAuthenticated,
        isLocked,
        isReady,
        signin,
        signout,
        unlock,
        userKey,
    };

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};
