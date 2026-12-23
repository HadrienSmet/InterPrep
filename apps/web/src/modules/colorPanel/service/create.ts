import { call, HTTP_METHODS } from "@/utils";

import { ColorPanelType } from "../types";

import { ROUTE } from "./const";

/** The panel and every colour carry their client id (`encryptColorPanelNames`) */
type CreateColorPanelParams = 
	& ColorPanelType 
	& { readonly workspaceId?: string; };
export const create = async (params: CreateColorPanelParams) => {
    const response = await call<ColorPanelType>({
        body: params,
        method: HTTP_METHODS.POST,
        route: ROUTE,
    });

    return (response);
};
