import { describe, expect, it } from "vitest";

import { LOCAL_STORAGE } from "@/utils";

import { clearLegacyAuthTokens } from "./legacyTokens";

describe("clearLegacyAuthTokens", () => {
	it("removes the pre-cookie tokens and the stale v1 salt, and keeps the current session values", () => {
		localStorage.setItem(LOCAL_STORAGE.legacyToken, "old-access");
		localStorage.setItem(LOCAL_STORAGE.legacyRefresh, "old-refresh");
		localStorage.setItem("cryptoSalt", "c2FsdA==");
		localStorage.setItem(LOCAL_STORAGE.userId, "user-1");

		clearLegacyAuthTokens();

		expect(localStorage.getItem(LOCAL_STORAGE.legacyToken)).toBeNull();
		expect(localStorage.getItem(LOCAL_STORAGE.legacyRefresh)).toBeNull();
		expect(localStorage.getItem("cryptoSalt")).toBeNull();
		expect(localStorage.getItem(LOCAL_STORAGE.userId)).toBe("user-1");
	});
});
