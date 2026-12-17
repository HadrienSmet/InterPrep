import { call, CallOutput, HTTP_METHODS } from "@/utils";

import { getPdfRoute } from "./const";

type DeleteApiParams = {
    readonly fileId: string;
    readonly preparationId: string;
};
/** Deletes a file of a preparation (row, occurrences and, best effort, its S3 object). A 404 means already deleted. */
export const deleteApi = async ({ fileId, preparationId }: DeleteApiParams): Promise<CallOutput<{ readonly id: string; }>> => {
    const response = await call<{ readonly id: string; }>({
        method: HTTP_METHODS.DELETE,
        route: `${getPdfRoute(preparationId)}/${fileId}`,
    });

    return (response);
};
