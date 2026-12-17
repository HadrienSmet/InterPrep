import { CookieOptions, Response } from "express";

/** Name of the httpOnly cookie carrying the refresh token. */
export const REFRESH_TOKEN_COOKIE_NAME = "refresh_token";
/** Refresh token lifetime: JWT `exp` and cookie `Max-Age`. */
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
/** The cookie is only sent to /auth/* (refresh and logout read it; no other route needs it). */
export const REFRESH_TOKEN_COOKIE_PATH = "/auth";

/**
 * Attributes of the refresh token cookie, read from the environment at call time:
 * - `COOKIE_SECURE`: `Secure` attribute, on unless set to `false` (local http development);
 * - `COOKIE_DOMAIN`: optional `Domain` attribute; unset = host-only cookie (recommended: only the API host gets it).
 * `SameSite=Lax` works because the API is served from a subdomain of the web app (same site).
 */
export const getRefreshTokenCookieOptions = (): CookieOptions => {
	const domain = process.env.COOKIE_DOMAIN?.trim();

	return ({
		httpOnly: true,
		path: REFRESH_TOKEN_COOKIE_PATH,
		sameSite: "lax",
		secure: process.env.COOKIE_SECURE !== "false",
		...(domain ? { domain } : {}),
	});
};

export const setRefreshTokenCookie = (response: Response, refreshToken: string): void => {
	response.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, {
		...getRefreshTokenCookieOptions(),
		maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
	});
};

export const clearRefreshTokenCookie = (response: Response): void => {
	response.clearCookie(REFRESH_TOKEN_COOKIE_NAME, getRefreshTokenCookieOptions());
};
