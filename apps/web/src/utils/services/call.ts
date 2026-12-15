import { refreshAccessToken } from "@/modules/auth";

import { getAccessToken } from "./accessToken";

export const HTTP_METHODS = {
    GET: "GET",
    DELETE: "DELETE",
    PATCH: "PATCH",
    POST: "POST",
    PUT: "PUT",
} as const;
type MethodWithBody =
    | typeof HTTP_METHODS.PATCH
    | typeof HTTP_METHODS.POST
    | typeof HTTP_METHODS.PUT;
type CallWithoutBodyParams = {
    readonly route: string;
    readonly method:
        | typeof HTTP_METHODS.DELETE
        | typeof HTTP_METHODS.GET;
};
type CallWithBodyParams = {
    readonly body: Record<string, any>;
    readonly method: MethodWithBody;
    readonly route: string;
};
type CallParams =
    (
        | CallWithoutBodyParams
        | CallWithBodyParams
    )
    & {
        readonly headers?: any;
        readonly skipRefresh?: boolean;
    };
export type CallOutput<T> =
	| {
		readonly data: T;
		readonly success: true;
	}
	| {
		readonly message: string;
		readonly success: false;
	};

/** Must match the server's CsrfGuard (`apps/server/src/common/guards/csrf.guard.ts`). */
export const CSRF_HEADER = {
	"X-Requested-With": "leonor",
} as const;

const HEADERS = {
	"Content-Type": "application/json",
	...CSRF_HEADER,
} as const;

const ABORTION_TIMEOUT = 120_000 as const;

type RawResponse = {
	readonly ok: boolean;
	readonly status: number;
	readonly text: string;
};

/**
 * Parses a successful response body: an empty body (e.g. 204 No Content) yields `null` and a body that is not
 * JSON yields the raw text, so a 2xx response never makes `call()` throw.
 */
const parseSuccessBody = <T>(text: string): T => {
	if (text.trim() === "") {
		return (null as T);
	}

	try {
		return (JSON.parse(text) as T);
	} catch {
		return (text as T);
	}
};

/**
 * One fetch with its own AbortController, aborted after ABORTION_TIMEOUT (body reading included).
 * The timer is always cleared, whether the request succeeds, fails or throws.
 */
const fetchWithTimeout = async (url: string, requestInit: RequestInit): Promise<RawResponse> => {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), ABORTION_TIMEOUT);

	try {
		const response = await fetch(url, {
			...requestInit,
			signal: controller.signal,
		});

		return ({
			ok: response.ok,
			status: response.status,
			text: await response.text(),
		});
	} finally {
		clearTimeout(timeoutId);
	}
};

/**
 * Single HTTP client for the API (`${VITE_API_URL}/${route}`): JSON body, bearer access token from memory,
 * `credentials: "include"` (the httpOnly refresh token cookie is sent to /auth/*), CSRF header,
 * 120 s abort timeout per attempt. On 401/403 it refreshes the access token once and retries (unless `skipRefresh`).
 * Never throws on HTTP errors: returns `{ success: false, message }` with the raw response text.
 * A 2xx with an empty body resolves `data` to `null`, a non-JSON 2xx body to the raw text.
 * Network errors and timeouts (aborts) still reject.
 */
export const call = async <T>({ skipRefresh = false, ...params }: CallParams): Promise<CallOutput<T>> => {
	let token = getAccessToken();

	const requestInit: RequestInit = {
		credentials: "include",
		headers: {
			...HEADERS,
			...(token ? { Authorization: `Bearer ${token}` } : {})
		},
		method: params.method,
	};

	if (params.headers) {
		requestInit.headers = {
			...requestInit.headers,
			...params.headers,
		};
	}

	if (
		params.method === HTTP_METHODS.PATCH ||
		params.method === HTTP_METHODS.POST ||
		params.method === HTTP_METHODS.PUT
	) {
		requestInit.body = JSON.stringify(params.body);
	}

	const url = `${import.meta.env.VITE_API_URL}/${params.route}`;
	let response = await fetchWithTimeout(url, requestInit);

	// Checking if can be succeeded with new token
	if ((response.status === 401 || response.status === 403) && !skipRefresh) {
		token = await refreshAccessToken();

		if (token) {
			response = await fetchWithTimeout(url, {
				...requestInit,
				headers: {
					...requestInit.headers,
					Authorization: `Bearer ${token}`,
				}
			});
		}
	}

	if (response.ok) {
		return ({
			success: true,
			data: parseSuccessBody<T>(response.text),
		});
	}

	return ({
		success: false,
		message: response.text,
	});
};
