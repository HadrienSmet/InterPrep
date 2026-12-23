import { call, HTTP_METHODS } from "@/utils";

import { Workspace } from "../types";

import { ROUTE } from "./const";

type CreateWorkspaceParams = {
    /** Client id (crypto.randomUUID()): the encrypted name is bound to it */
    readonly id: string;
    readonly languages: Array<string>;
    readonly name: string;
    readonly nativeLanguage: string;
};
export const create = async (params: CreateWorkspaceParams) => {
    const response = await call<Workspace>({
        body: params,
        method: HTTP_METHODS.POST,
        route: ROUTE,
    });

    return (response);
};
