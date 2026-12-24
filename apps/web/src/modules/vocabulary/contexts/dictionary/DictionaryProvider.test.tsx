import { ReactNode } from "react";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeAuthValue, TestProviders } from "@/test/render";

import { getAllFromWorkspace } from "../../services";

import { useDictionary } from "./DictionaryContext";
import { DictionaryProvider } from "./DictionaryProvider";

// Stable object: the fetch effect depends on the workspace languages
const CURRENT_WORKSPACE = { id: "workspace-1", languages: ["en", "fr"] };

vi.mock("@/modules/workspace", () => ({
    useWorkspaces: () => ({ currentWorkspace: CURRENT_WORKSPACE }),
}));
vi.mock("../../services", () => ({ getAllFromWorkspace: vi.fn() }));

const ERROR = "The dictionary could not be loaded. Check your connection and try again.";

const renderDictionary = () => renderHook(() => useDictionary(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
        // The key is never used on these failure paths: nothing is decrypted
        <TestProviders auth={makeAuthValue({ userKey: {} as CryptoKey })}>
            <DictionaryProvider>{children}</DictionaryProvider>
        </TestProviders>
    ),
});

describe("DictionaryProvider failures", () => {
    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.mocked(getAllFromWorkspace).mockReset();
    });

    it.each([
        ["refused by the server", () => vi.mocked(getAllFromWorkspace).mockResolvedValue({ success: false, message: "Internal server error" })],
        ["server unreachable", () => vi.mocked(getAllFromWorkspace).mockRejectedValue(new TypeError("Failed to fetch"))],
    ])("stops the loader and shows an alert when the terms cannot be loaded (%s)", async (_label, mockFailure) => {
        mockFailure();
        const { result } = renderDictionary();

        act(() => result.current.setShouldFetch(true));

        expect(await screen.findByRole("alert")).toHaveTextContent(ERROR);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.terms).toEqual([]);
        expect(getAllFromWorkspace).toHaveBeenCalledWith("workspace-1");
    });
});
