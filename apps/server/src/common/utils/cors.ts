import { CorsOptions } from "@nestjs/common/interfaces/external/cors-options.interface";

import { CSRF_HEADER_NAME } from "../guards/csrf.guard";

/**
 * CORS options applied in main.ts. Exactly one origin is allowed (`CLIENT_URL`, trailing slash ignored), never `*`,
 * because credentials are allowed: the web app sends the httpOnly refresh token cookie with `credentials: "include"`.
 * Requests without `Origin` (curl, server-to-server, same-origin GET) are let through: CORS is a browser protection.
 */
export const createCorsOptions = (): CorsOptions => ({
	allowedHeaders: ["Content-Type", "Authorization", CSRF_HEADER_NAME],
	credentials: true,
	methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
	origin: (origin: string | undefined, callback: (error: Error | null, isAllowed?: boolean) => void) => {
		if (!origin) {
			return (callback(null, true));
		}

		const allowedOrigin = (process.env.CLIENT_URL ?? "").replace(/\/$/, "");
		const incomingOrigin = origin.replace(/\/$/, "");

		return (callback(null, allowedOrigin !== "" && incomingOrigin === allowedOrigin));
	},
});
