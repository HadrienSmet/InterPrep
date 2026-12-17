import { call, CallOutput, HTTP_METHODS } from "@/utils";

import { getRoute } from "./const";

type RemoveParams = {
    readonly preparationId: string;
    readonly workspaceId: string;
};
/** Deletes a preparation with its files (and, best effort, their S3 objects). A 404 means already deleted. */
export const remove = async ({ preparationId, workspaceId }: RemoveParams): Promise<CallOutput<{ readonly id: string; }>> => {
    const response = await call<{ readonly id: string; }>({
        method: HTTP_METHODS.DELETE,
        route: `${getRoute(workspaceId)}/${preparationId}`,
    });

    return (response);
};
