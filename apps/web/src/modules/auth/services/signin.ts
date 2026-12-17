import { call, HTTP_METHODS } from "@/utils";

import { AuthTokens } from "../types";

import { ROUTE } from "./const";

type SigninParams = {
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
