type ServerError = {
	readonly error: string;
	/** An error code (string), or the list of validation errors (array) when the ValidationPipe rejects a body */
	readonly message: string | Array<string>;
	readonly statusCode: number;
};
/** Code used when a server error carries no single error code (validation errors, non-JSON body…) */
export const UNKNOWN_ERROR_CODE = "unknown";
/** Extracts the error code of a NestJS error body, mapped by the UI under `auth.errors.*`. Never throws. */
export const handleError = (message: string): string => {
	try {
		const error = JSON.parse(message) as Partial<ServerError> | null;

		return (typeof error?.message === "string" && error.message !== "" ? error.message : UNKNOWN_ERROR_CODE);
	} catch {
		return (UNKNOWN_ERROR_CODE);
	}
};
/** True when a failed `call()` message is a NestJS 404 body (`{ statusCode: 404, ... }`). */
export const isNotFoundError = (message: string): boolean => {
	try {
		return ((JSON.parse(message) as Partial<ServerError>)?.statusCode === 404);
	} catch {
		return (false);
	}
};
