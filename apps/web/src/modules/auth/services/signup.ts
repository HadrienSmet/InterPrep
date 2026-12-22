import { call, HTTP_METHODS } from "@/utils";

import { AccountKeysBody, AuthTokens } from "../types";

import { ROUTE } from "./const";

type SignupParams =
	& AccountKeysBody
	& {
		readonly email: string;
	};
export const signup = async (params: SignupParams) => {
    const response = await call<AuthTokens>({
        route: `${ROUTE}/signup`,
        method: HTTP_METHODS.POST,
        body: params,
        // A 401/403 here means wrong credentials, not an expired access token: never refresh-and-retry
        skipRefresh: true,
    });

    return (response);
};
