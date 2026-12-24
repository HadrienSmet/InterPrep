import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/render";

import { WorkspaceForm } from "./WorkspaceForm";

const addNewWorkspace = vi.fn();

vi.mock("../../context", () => ({
    useWorkspaces: () => ({ addNewWorkspace }),
}));
vi.mock("@/modules/colorPanel", () => ({
    useColorPanels: () => ({ colorPanels: [] }),
}));

const ERROR = "The workspace could not be created. Check your connection and try again.";

const submit = async () => {
    const user = userEvent.setup();
    renderWithProviders(<WorkspaceForm />);
    const button = screen.getByRole("button", { name: "Create new workspace" });
    await user.click(button);

    return (button);
};

describe("WorkspaceForm", () => {
    beforeEach(() => {
        addNewWorkspace.mockReset();
    });

    it("stops the loader and shows an alert when the server cannot be reached", async () => {
        addNewWorkspace.mockRejectedValue(new TypeError("Failed to fetch"));

        const button = await submit();

        expect(await screen.findByRole("alert")).toHaveTextContent(ERROR);
        await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
        expect(button).toBeEnabled();
    });

    it("shows an alert when the server refuses the workspace", async () => {
        addNewWorkspace.mockResolvedValue(undefined);

        const button = await submit();

        expect(await screen.findByRole("alert")).toHaveTextContent(ERROR);
        expect(button).toBeEnabled();
    });

    it("shows no alert when the workspace is created", async () => {
        addNewWorkspace.mockResolvedValue({ id: "workspace-1" });

        const button = await submit();

        await waitFor(() => expect(button).toBeEnabled());
        expect(addNewWorkspace).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});
