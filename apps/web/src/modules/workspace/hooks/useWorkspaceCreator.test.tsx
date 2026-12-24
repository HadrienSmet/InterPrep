import { ReactNode } from "react";
import { act, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestProviders } from "@/test/render";

import { useWorkSpaceCreator } from "./useWorkspaceCreator";

const addNewWorkspace = vi.fn();
const navigate = vi.fn();

vi.mock("@/modules/workspace", () => ({
    useWorkspaces: () => ({ addNewWorkspace }),
}));
vi.mock("@/modules/router", () => ({
    useLocaleNavigate: () => navigate,
}));

const ERROR = "The workspace could not be created. Check your connection and try again.";

/** Goes through every step: the last one creates the workspace */
const createWorkspace = async () => {
    const { result } = renderHook(() => useWorkSpaceCreator(), {
        wrapper: ({ children }: { readonly children: ReactNode }) => (<TestProviders>{children}</TestProviders>),
    });

    await act(async () => {
        await result.current.nextStep();
    });
    await act(async () => {
        await result.current.nextStep();
    });

    return (result);
};

describe("useWorkSpaceCreator", () => {
    beforeEach(() => {
        addNewWorkspace.mockReset();
        navigate.mockReset();
    });

    it.each([
        ["the server refuses it", () => addNewWorkspace.mockResolvedValue(undefined)],
        ["the server cannot be reached", () => addNewWorkspace.mockRejectedValue(new TypeError("Failed to fetch"))],
    ])("stops the loader, shows an alert and stays on the creator when %s", async (_label, mockFailure) => {
        mockFailure();

        const result = await createWorkspace();

        expect(addNewWorkspace).toHaveBeenCalledTimes(1);
        expect(result.current.isPending).toBe(false);
        expect(await screen.findByRole("alert")).toHaveTextContent(ERROR);
        expect(navigate).not.toHaveBeenCalled();
    });

    it("navigates home without alert when the workspace is created", async () => {
        addNewWorkspace.mockResolvedValue({ id: "workspace-1" });

        const result = await createWorkspace();

        expect(result.current.isPending).toBe(false);
        expect(navigate).toHaveBeenCalledWith("/");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});
