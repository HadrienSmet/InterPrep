import { call, CallOutput, HTTP_METHODS } from "@/utils";

import { ROUTE } from "./const";

/**
 * B25: deletes an uploaded PDF whose file row could not be created. The server only deletes an object under the
 * user's own prefix that no file row points to (409 otherwise).
 */
export const deleteS3 = async (key: string): Promise<CallOutput<{ readonly deleted: boolean; }>> => {
    const response = await call<{ readonly deleted: boolean; }>({
        method: HTTP_METHODS.DELETE,
        route: `${ROUTE}/object?key=${encodeURIComponent(key)}`,
    });

    return (response);
};
