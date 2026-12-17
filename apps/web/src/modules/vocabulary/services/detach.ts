import { call, HTTP_METHODS } from "@/utils";

import { getRoute } from "./const";

type DetachParams = {
    readonly preparationId: string;
    readonly termId: string;
    readonly workspaceId: string;
};
/** Detaches a term from a preparation (the term itself stays in the workspace dictionary). */
export const detachFromPreparation = async ({ preparationId, termId, workspaceId }: DetachParams) => {
    const response = await call<{ readonly ok: boolean; }>({
        method: HTTP_METHODS.DELETE,
        route: `${getRoute(workspaceId, preparationId)}/${termId}`,
    });

    return (response);
};
