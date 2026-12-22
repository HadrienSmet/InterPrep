import { call, HTTP_METHODS } from "@/utils";

import { ROUTE } from "./const";

type UnlockParams = {
	readonly authKey: string;
};
/** v2 account: proves the password with `authKey` and gets the wrapped data key back. */
export const unlock = async (params: UnlockParams) => {
	const response = await call<{ wrappedDek: string }>({
		route: `${ROUTE}/unlock`,
		method: HTTP_METHODS.POST,
		body: params,
	});

	return (response);
};

type LegacyUnlockParams = {
    readonly password: string;
    readonly userId: string;
};
/** Legacy (v1) account: the server checks the password itself. */
export const unlockLegacy = async (params: LegacyUnlockParams) => {
    const response = await call<{ isPasswordValid: boolean }>({
        route: `${ROUTE}/unlock`,
        method: HTTP_METHODS.POST,
        body: params,
    });

    return (response);
};
