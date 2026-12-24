import { ReactNode } from "react";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeAuthValue, TestProviders } from "@/test/render";

import { VOCABULARY } from "@/modules/vocabulary";

import { getAll } from "../../services";

import { usePreparations } from "./PreparationsContext";
import { PreparationsProvider } from "./PreparationsProvider";

vi.mock("@/modules/workspace", () => ({
    useWorkspaces: () => ({ currentWorkspace: { id: "workspace-1" } }),
}));
vi.mock("@/modules/files", () => ({ FILES: { deleteApi: vi.fn() } }));
vi.mock("@/modules/folders", () => ({
    buildFoldersStructure: vi.fn(async () => ({ foldersActions: {}, foldersStructures: [] })),
    countFiles: vi.fn(() => 0),
}));
vi.mock("@/modules/vocabulary", () => ({ VOCABULARY: { getAllFromPreparation: vi.fn() } }));
vi.mock("../../services", () => ({ getAll: vi.fn(), remove: vi.fn() }));
vi.mock("../../utils", () => ({ cleanupAbandonedSaves: vi.fn(async () => undefined) }));

const LOAD_ERROR = "The preparations could not be loaded. Check your connection and try again.";
const OPEN_ERROR = "This preparation could not be opened. Check your connection and try again.";

const refused = { success: false as const, message: "Internal server error" };
const unreachable = new TypeError("Failed to fetch");

const renderPreparations = () => renderHook(() => usePreparations(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
        // The key is never used on these failure paths: nothing is decrypted
        <TestProviders auth={makeAuthValue({ userKey: {} as CryptoKey })}>
            <PreparationsProvider>{children}</PreparationsProvider>
        </TestProviders>
    ),
});

describe("PreparationsProvider failures", () => {
    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.mocked(getAll).mockReset();
        vi.mocked(VOCABULARY.getAllFromPreparation).mockReset();
    });

    it.each([
        ["refused by the server", () => vi.mocked(getAll).mockResolvedValue(refused)],
        ["server unreachable", () => vi.mocked(getAll).mockRejectedValue(unreachable)],
    ])("stops the loader and shows an alert when the list cannot be loaded (%s)", async (_label, mockFailure) => {
        mockFailure();
        const { result } = renderPreparations();

        act(() => result.current.setShouldFetch(true));

        expect(await screen.findByRole("alert")).toHaveTextContent(LOAD_ERROR);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(getAll).toHaveBeenCalledWith("workspace-1");
    });

    it("exposes the failed list load, and loads it again on retry", async () => {
        vi.mocked(getAll).mockRejectedValueOnce(unreachable).mockResolvedValueOnce({ success: true, data: [] });
        const { result } = renderPreparations();

        act(() => result.current.setShouldFetch(true));
        await waitFor(() => expect(result.current.hasOverviewError).toBe(true));
        expect(result.current.hasFetchedOverview).toBe(false);

        act(() => result.current.setShouldFetch(true));
        await waitFor(() => expect(result.current.hasFetchedOverview).toBe(true));
        expect(result.current.hasOverviewError).toBe(false);
        expect(getAll).toHaveBeenCalledTimes(2);
    });

    it.each([
        ["refused by the server", () => vi.mocked(VOCABULARY.getAllFromPreparation).mockResolvedValue(refused)],
        ["server unreachable", () => vi.mocked(VOCABULARY.getAllFromPreparation).mockRejectedValue(unreachable)],
    ])("stops the loader and shows an alert when a preparation cannot be opened (%s)", async (_label, mockFailure) => {
        mockFailure();
        const { result } = renderPreparations();

        act(() => result.current.setSelectedPreparation("preparation-1"));

        expect(await screen.findByRole("alert")).toHaveTextContent(OPEN_ERROR);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.preparationsRecord).not.toHaveProperty("preparation-1");
    });
});
