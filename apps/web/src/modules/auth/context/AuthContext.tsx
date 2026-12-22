import { createContext, useContext } from "react";

import { getContextError } from "@/contexts/utils";

/** `message`: an error code translated under `auth.errors.*` (server codes, password policy, `unknown`). */
export type AuthOutcome =
    | { readonly success: true }
    | { readonly message: string; readonly success: false };

/** Recovery key to show once (RecoveryKeyModal), with why it was created. */
export type PendingRecoveryKey = {
    readonly formatted: string;
    readonly reason: "signup" | "upgrade";
};

type AuthContextType = {
    /** The user saved the pending recovery key: forget it */
    readonly acknowledgeRecoveryKey: () => void;
    readonly isAuthenticated: boolean;
    readonly isLocked: boolean;
    readonly isReady: boolean;
    readonly pendingRecoveryKey: PendingRecoveryKey | null;
    /** Signs in and unlocks (a legacy account is upgraded on the way). Never throws. */
    readonly signin: (email: string, password: string) => Promise<AuthOutcome>;
    readonly signout: () => void;
    /** Checks the password policy, creates a v2 account, signs in and unlocks. Never throws. */
    readonly signup: (email: string, password: string) => Promise<AuthOutcome>;
    /** Re-derives the key after a reload. False when the password is wrong (the caller signs out). */
    readonly unlock: (password: string) => Promise<boolean>;
    readonly userKey: CryptoKey | null;
};

export const AuthContext = createContext<AuthContextType | null>(null);

export const useAuth = () => {
    const ctx = useContext(AuthContext);

    if (!ctx) {
        throw new Error(getContextError("useAuth", "AuthProvider"));
    }

    return (ctx);
};
