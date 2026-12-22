import { createContext, useContext } from "react";

import { getContextError } from "@/contexts/utils";

/** `message`: an error code translated under `auth.errors.*` (server codes, password policy, `unknown`). */
export type AuthOutcome =
    | { readonly success: true }
    | { readonly message: string; readonly success: false };

/**
 * Recovery key to show once (RecoveryKeyModal), with why it was created: a new account, the upgrade of a legacy one,
 * a replacement asked in the settings, or a recovery (the used key is always replaced).
 */
export type PendingRecoveryKey = {
    readonly formatted: string;
    readonly reason: "recovery" | "replacement" | "signup" | "upgrade";
};

type AuthContextType = {
    /** The user saved the pending recovery key: forget it */
    readonly acknowledgeRecoveryKey: () => void;
    /**
     * Re-wraps the data key with a new password (policy checked first). A wrong current password is an error
     * (`wrong_credentials`), never a sign out. Never throws.
     */
    readonly changePassword: (currentPassword: string, newPassword: string) => Promise<AuthOutcome>;
    readonly isAuthenticated: boolean;
    readonly isLocked: boolean;
    readonly isReady: boolean;
    readonly pendingRecoveryKey: PendingRecoveryKey | null;
    /**
     * Sets a new password with the recovery key (`invalid_recovery_key` when malformed, `recovery_failed` when
     * refused), signs in, unlocks and shows the new recovery key that replaces the used one. Never throws.
     */
    readonly recover: (email: string, recoveryKey: string, newPassword: string) => Promise<AuthOutcome>;
    /** ISO date of the current recovery key, null for a legacy account or when unknown */
    readonly recoveryKeyCreatedAt: string | null;
    /** Replaces the recovery key after checking the current password, then shows the new one. Never throws. */
    readonly replaceRecoveryKey: (currentPassword: string) => Promise<AuthOutcome>;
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
