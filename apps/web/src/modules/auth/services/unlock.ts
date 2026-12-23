import { call, HTTP_METHODS } from "@/utils";

import { ROUTE } from "./const";

type UnlockParams = {
	readonly authKey: string;
};
/** Proves the password with `authKey` and gets the wrapped data key back. */
export const unlock = async (params: UnlockParams) => {
	const response = await call<{ wrappedDek: string }>({
		route: `${ROUTE}/unlock`,
		method: HTTP_METHODS.POST,
		body: params,
	});

	return (response);
};
