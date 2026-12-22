import { call, HTTP_METHODS } from "@/utils";

import { ROUTE } from "./const";

/** `authKey` proves the current password; the previous recovery key stops working. */
type ReplaceRecoveryKeyParams = {
	readonly authKey: string;
	readonly recoveryAuth: string;
	readonly wrappedDekRecovery: string;
};
export const replaceRecoveryKey = async (params: ReplaceRecoveryKeyParams) => {
	const response = await call<{ recoveryKeyCreatedAt: string }>({
		route: `${ROUTE}/recovery-key`,
		method: HTTP_METHODS.PUT,
		body: params,
	});

	return (response);
};
