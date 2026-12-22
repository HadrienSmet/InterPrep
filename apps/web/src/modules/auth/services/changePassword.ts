import { call, HTTP_METHODS, KdfParams } from "@/utils";

import { AuthTokens } from "../types";

import { ROUTE } from "./const";

/** `currentAuthKey` proves the current password; the rest is the same data key wrapped by the new password's KEK. */
type ChangePasswordParams = {
	readonly authKey: string;
	readonly currentAuthKey: string;
	readonly kdfParams: KdfParams;
	readonly kdfSalt: string;
	readonly wrappedDek: string;
};
/** v2 account only. Answers a new session (refresh cookie rotated), without `wrappedDek`. */
export const changePassword = async (params: ChangePasswordParams) => {
	const response = await call<AuthTokens>({
		route: `${ROUTE}/password`,
		method: HTTP_METHODS.POST,
		body: params,
	});

	return (response);
};
