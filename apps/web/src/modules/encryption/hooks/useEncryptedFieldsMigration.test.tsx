import { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContextValue, makeAuthValue } from "@/test/render";

import { AuthContext } from "@/modules/auth/context/AuthContext";

import { runEncryptedFieldsMigrationExclusively } from "../utils";

import { MIGRATION_START_DELAY_MS, useEncryptedFieldsMigration } from "./useEncryptedFieldsMigration";

vi.mock("../utils", () => ({
	apiMigrationSource: {},
	runEncryptedFieldsMigrationExclusively: vi.fn(),
}));

const KEY = { type: "secret" } as CryptoKey;

const renderMigrationHook = (initialAuth: AuthContextValue) => {
	let auth = initialAuth;
	const wrapper = ({ children }: { readonly children: ReactNode }) => (
		<AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
	);
	const hook = renderHook(() => useEncryptedFieldsMigration(), { wrapper });

	return ({
		...hook,
		setAuth: (next: AuthContextValue) => {
			auth = next;
			hook.rerender();
		},
	});
};

describe("useEncryptedFieldsMigration", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.mocked(runEncryptedFieldsMigrationExclusively).mockReset().mockResolvedValue(null);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("waits for the key (locked session) before starting", async () => {
		const { setAuth } = renderMigrationHook(makeAuthValue({ isLocked: true, userKey: null }));

		await act(async () => { vi.advanceTimersByTime(MIGRATION_START_DELAY_MS * 2); });
		expect(runEncryptedFieldsMigrationExclusively).not.toHaveBeenCalled();

		setAuth(makeAuthValue({ userKey: KEY }));
		await act(async () => { vi.advanceTimersByTime(MIGRATION_START_DELAY_MS - 1); });
		expect(runEncryptedFieldsMigrationExclusively).not.toHaveBeenCalled();

		await act(async () => { vi.advanceTimersByTime(1); });
		expect(runEncryptedFieldsMigrationExclusively).toHaveBeenCalledTimes(1);
		expect(vi.mocked(runEncryptedFieldsMigrationExclusively).mock.calls[0][0].userKey).toBe(KEY);
	});

	it("runs only once per key, even across re-renders", async () => {
		const { rerender } = renderMigrationHook(makeAuthValue({ userKey: KEY }));

		await act(async () => { vi.advanceTimersByTime(MIGRATION_START_DELAY_MS); });
		rerender();
		await act(async () => { vi.advanceTimersByTime(MIGRATION_START_DELAY_MS); });

		expect(runEncryptedFieldsMigrationExclusively).toHaveBeenCalledTimes(1);
	});

	it("exposes the progress while running, and never throws when the migration fails", async () => {
		let reject: (error: Error) => void = () => undefined;
		vi.mocked(runEncryptedFieldsMigrationExclusively).mockImplementation(({ onProgress }) => {
			onProgress?.({ done: 1, total: 4 });
			return (new Promise((_, rejectPromise) => { reject = rejectPromise; }));
		});
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const { result } = renderMigrationHook(makeAuthValue({ userKey: KEY }));

		await act(async () => { vi.advanceTimersByTime(MIGRATION_START_DELAY_MS); });
		expect(result.current).toEqual({ done: 1, total: 4 });

		await act(async () => { reject(new Error("boom")); });
		expect(result.current).toBeNull();
		expect(consoleError).toHaveBeenCalled();
	});
});
