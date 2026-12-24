import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/render";

import { Workspace } from "../../types";

import { WorkspaceCardContent } from "./WorkspaceCard";

const updateWorkspace = vi.fn();

vi.mock("../../context", () => ({
    useWorkspaces: () => ({
        changeWorkspace: vi.fn(),
        currentWorkspace: null,
        removeWorkspace: vi.fn(),
        updateWorkspace,
        workspaces: {},
    }),
}));
vi.mock("@/modules/colorPanel", () => ({
    useColorPanels: () => ({ colorPanels: [] }),
}));

const WORKSPACE: Workspace = {
    _count: { preparations: 0, vocabularyTerms: 0 },
    colorPanelId: null,
    id: "workspace-1",
    languages: ["en", "fr"],
    name: "Economy",
    nativeLanguage: "fr",
    userId: "user-1",
};

const submit = async () => {
    const user = userEvent.setup();
    const stopEditing = vi.fn();
    renderWithProviders(
        <WorkspaceCardContent
            draft={{ ...WORKSPACE, name: "Renamed" }}
            setDraft={vi.fn()}
            stopEditing={stopEditing}
            toggleEdit={vi.fn()}
            workspace={WORKSPACE}
        />,
    );
    const button = screen.getByRole("button", { name: "Update" });
    await user.click(button);

    return ({ button, stopEditing });
};

describe("WorkspaceCardContent", () => {
    beforeEach(() => {
        updateWorkspace.mockReset();
    });

    it("stays in edit mode and stops the loader when the update fails", async () => {
        let resolveUpdate: (isUpdated: boolean) => void = () => undefined;
        updateWorkspace.mockReturnValue(new Promise<boolean>(resolve => {
            resolveUpdate = resolve;
        }));

        const { button, stopEditing } = await submit();
        expect(button).toHaveAttribute("aria-busy", "true");

        resolveUpdate(false);

        await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
        expect(button).toBeEnabled();
        expect(stopEditing).not.toHaveBeenCalled();
        expect(updateWorkspace).toHaveBeenCalledWith({ body: { ...WORKSPACE, name: "Renamed" }, id: WORKSPACE.id });
    });

    it("leaves edit mode when the update succeeds", async () => {
        updateWorkspace.mockResolvedValue(true);

        const { stopEditing } = await submit();

        await waitFor(() => expect(stopEditing).toHaveBeenCalledTimes(1));
    });
});
