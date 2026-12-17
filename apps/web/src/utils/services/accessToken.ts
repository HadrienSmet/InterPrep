/**
 * The access token lives in memory only (never in localStorage, so an XSS cannot read it from storage and it does
 * not survive a reload). After a reload, `AuthProvider` gets a new one from `POST /auth/refresh`, authenticated by
 * the httpOnly refresh token cookie.
 */
let accessToken: string | null = null;

export const getAccessToken = (): string | null => (accessToken);

export const setAccessToken = (token: string | null): void => {
	accessToken = token;
};
