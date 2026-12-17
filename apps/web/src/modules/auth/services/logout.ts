import { call, HTTP_METHODS } from "@/utils";

import { ROUTE } from "./const";

/** Revokes the refresh token on the server and expires its httpOnly cookie (answers 204, even without cookie). */
export const logout = async () => {
	const response = await call<null>({
		body: {},
		method: HTTP_METHODS.POST,
		route: `${ROUTE}/logout`,
		skipRefresh: true,
	});

	return (response);
};
