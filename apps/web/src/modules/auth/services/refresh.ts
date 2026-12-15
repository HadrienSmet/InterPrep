import { call, HTTP_METHODS } from "@/utils";

import { AuthTokens } from "../types";

import { ROUTE } from "./const";

/** Authenticated by the httpOnly refresh token cookie (sent thanks to `credentials: "include"` in `call()`). */
export const refreshAccess = async () => {
    const response = await call<AuthTokens>({
        body: {},
        method: HTTP_METHODS.POST,
        route: `${ROUTE}/refresh`,
        skipRefresh: true,
    });

    return (response);
};
