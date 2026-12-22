import { call, HTTP_METHODS } from "@/utils";

import { AccountKeysBody } from "../types";

import { ROUTE } from "./const";

/** The legacy password is checked again by the server, so a stolen access token cannot replace the keys (D8). */
type UpgradeParams =
	& AccountKeysBody
	& {
		readonly password: string;
	};
/** Turns the legacy account of the session into a v2 one. Last request ever carrying its password. */
export const upgrade = async (params: UpgradeParams) => {
	const response = await call<{ kdfVersion: 2 }>({
		route: `${ROUTE}/upgrade`,
		method: HTTP_METHODS.POST,
		body: params,
	});

	return (response);
};
