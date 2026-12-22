import { call, HTTP_METHODS } from "@/utils";

import { AuthTokens } from "../types";

import { ROUTE } from "./const";

/** v2 accounts prove the password with `authKey`; only a legacy (v1) account sends the password itself. */
type SigninParams =
	| {
		readonly authKey: string;
		readonly email: string;
	}
	| {
		readonly email: string;
		readonly password: string;
	};
export const signin = async (params: SigninParams) => {
    const response = await call<AuthTokens>({
        route: `${ROUTE}/signin`,
        method: HTTP_METHODS.POST,
        body: params,
        // A 401/403 here means wrong credentials, not an expired access token: never refresh-and-retry
        skipRefresh: true,
    });

    return (response);
};
