import { KdfParams } from "@/utils";

/** How the keys of an account are derived (plan key-management §4.7). Not secret: cached in localStorage. */
export type KdfInfo = {
	readonly kdfParams: KdfParams;
	readonly kdfSalt: string;
	readonly kdfVersion: 2;
};

/**
 * Session `user` of signup / signin / refresh. `wrappedDek` only comes with signup and signin. `kdfVersion` is typed
 * as received: anything but a complete v2 answer is treated as missing KDF info.
 */
export type SessionUser = {
	readonly email: string;
	readonly id: string;
	readonly kdfParams?: KdfParams;
	readonly kdfSalt?: string;
	readonly kdfVersion: number;
	readonly recoveryKeyCreatedAt?: string;
	readonly wrappedDek?: string;
};

/** Body of signup / signin / refresh. The refresh token is not in it: the server sets it in an httpOnly cookie. */
export type AuthTokens = {
    readonly access_token: string;
    readonly user: SessionUser;
};

/** Key material of a v2 account sent at signup: only values the server cannot derive the data key from. */
export type AccountKeysBody = {
	readonly authKey: string;
	readonly kdfParams: KdfParams;
	readonly kdfSalt: string;
	readonly recoveryAuth: string;
	readonly wrappedDek: string;
	readonly wrappedDekRecovery: string;
};
