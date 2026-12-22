import { call, HTTP_METHODS } from "@/utils";

import { KdfInfo } from "../types";

import { ROUTE } from "./const";

type PreloginParams = {
	readonly email: string;
};
/** How to derive the keys of `email` (an unknown email gets a plausible fake v2 answer from the server). */
export const prelogin = async (params: PreloginParams) => {
	const response = await call<KdfInfo>({
		route: `${ROUTE}/prelogin`,
		method: HTTP_METHODS.POST,
		body: params,
		skipRefresh: true,
	});

	return (response);
};
