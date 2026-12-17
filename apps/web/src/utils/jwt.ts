import { getAccessToken } from "./services/accessToken";

type JwtPayload = {
	readonly sub: string;
	readonly email: string;
	readonly iat: number;
	readonly exp: number;
};
export const decodeJwt = <T = JwtPayload>(token: string): T | null => {
	try {
		const parts = token.split(".");

		if (parts.length !== 3) throw new Error("Invalid JWT format");

		const payload = parts[1];

		const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
		const decoded = atob(base64);

		return (JSON.parse(decoded) as T);
	}
	catch (error) {
		console.error("Failed to decode JWT:", error);
		return (null);
	}
};

/** Email of the signed-in user, read from the access token kept in memory (never from localStorage) */
export const getUserEmail = (): string | undefined => {
	const token = getAccessToken();
	if (!token) return;

	return (decodeJwt(token)?.email);
};
