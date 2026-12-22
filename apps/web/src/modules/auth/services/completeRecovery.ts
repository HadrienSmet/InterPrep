import { call, HTTP_METHODS, KdfParams } from "@/utils";

import { AuthTokens } from "../types";

import { ROUTE } from "./const";

/** The used recovery key (`recoveryAuth`) is replaced by a new one (`newRecoveryAuth`), shown to the user once. */
type CompleteRecoveryParams = {
	readonly authKey: string;
	readonly email: string;
	readonly kdfParams: KdfParams;
	readonly kdfSalt: string;
	readonly newRecoveryAuth: string;
	readonly newWrappedDekRecovery: string;
	readonly recoveryAuth: string;
	readonly wrappedDek: string;
};
/** Sets a new password from the recovery key and signs in (answer with `wrappedDek`, refresh cookie rotated). */
export const completeRecovery = async (params: CompleteRecoveryParams) => {
	const response = await call<AuthTokens>({
		route: `${ROUTE}/recovery/complete`,
		method: HTTP_METHODS.POST,
		body: params,
		// A 403 here means a failed recovery, not an expired access token: never refresh-and-retry
		skipRefresh: true,
	});

	return (response);
};
