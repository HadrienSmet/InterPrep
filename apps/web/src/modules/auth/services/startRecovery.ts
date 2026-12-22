import { call, HTTP_METHODS } from "@/utils";

import { ROUTE } from "./const";

type StartRecoveryParams = {
	readonly email: string;
	readonly recoveryAuth: string;
};
/** Proves the recovery key and gets the data key wrapped by it. Any failure is the same 403 `recovery_failed`. */
export const startRecovery = async (params: StartRecoveryParams) => {
	const response = await call<{ wrappedDekRecovery: string }>({
		route: `${ROUTE}/recovery/start`,
		method: HTTP_METHODS.POST,
		body: params,
		// A 403 here means a failed recovery, not an expired access token: never refresh-and-retry
		skipRefresh: true,
	});

	return (response);
};
