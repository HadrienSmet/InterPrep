/**
 * Reads one cookie from a raw `Cookie` request header (RFC 6265 `name=value; name2=value2`).
 * Returns `undefined` when the header or the cookie is missing, or when its value is empty.
 * Values are URI-decoded the same way Express `res.cookie()` encodes them; a malformed encoding yields the raw value.
 */
export const readCookie = (cookieHeader: string | undefined, cookieName: string): string | undefined => {
	if (!cookieHeader) {
		return (undefined);
	}

	for (const pair of cookieHeader.split(";")) {
		const separatorIndex = pair.indexOf("=");
		if (separatorIndex === -1) {
			continue;
		}

		const name = pair.slice(0, separatorIndex).trim();
		if (name !== cookieName) {
			continue;
		}

		let value = pair.slice(separatorIndex + 1).trim();
		if (value.startsWith("\"") && value.endsWith("\"") && value.length >= 2) {
			value = value.slice(1, -1);
		}
		if (value === "") {
			return (undefined);
		}

		try {
			return (decodeURIComponent(value));
		} catch {
			return (value);
		}
	}

	return (undefined);
};
