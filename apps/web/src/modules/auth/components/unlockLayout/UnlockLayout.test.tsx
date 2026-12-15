import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AuthContextValue, makeAuthValue, renderWithProviders } from "@/test/render";

import { UnlockLayout } from "./UnlockLayout";

const renderLocked = (overrides: Partial<AuthContextValue> = {}) => {
    const auth = makeAuthValue({ isLocked: true, ...overrides });
    renderWithProviders(<UnlockLayout />, { auth });

    return (auth);
};
const getPasswordInput = () => screen.getByPlaceholderText("********");

describe("UnlockLayout", () => {
    it("renders nothing while the session is unlocked", () => {
        renderWithProviders(<UnlockLayout />, { auth: makeAuthValue({ isLocked: false }) });

        expect(screen.queryByRole("heading", { name: "Session locked" })).not.toBeInTheDocument();
    });

    it("asks for the password when the session is locked", () => {
        renderLocked();

        expect(screen.getByRole("heading", { name: "Session locked" })).toBeInTheDocument();
        expect(getPasswordInput()).toHaveAttribute("type", "password");
    });

    it("is translated according to the URL locale", () => {
        renderWithProviders(<UnlockLayout />, { auth: makeAuthValue({ isLocked: true }), route: "/fr" });

        expect(screen.getByRole("heading", { name: "Session bloquée" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Confirmer" })).toBeInTheDocument();
    });

    it("does not try to unlock with an empty password", async () => {
        const user = userEvent.setup();
        const auth = renderLocked();

        await user.click(screen.getByRole("button", { name: "Confirm" }));

        expect(auth.unlock).not.toHaveBeenCalled();
    });

    it("unlocks with the typed password on confirm", async () => {
        const user = userEvent.setup();
        const auth = renderLocked();

        await user.type(getPasswordInput(), "S3cret!pass");
        await user.click(screen.getByRole("button", { name: "Confirm" }));

        expect(auth.unlock).toHaveBeenCalledWith("S3cret!pass");
        expect(auth.signout).not.toHaveBeenCalled();
    });

    it("submits when Enter is pressed in the password field", async () => {
        const user = userEvent.setup();
        const auth = renderLocked();

        await user.type(getPasswordInput(), "S3cret!pass{Enter}");

        expect(auth.unlock).toHaveBeenCalledWith("S3cret!pass");
    });

    it("signs the user out when the password is wrong", async () => {
        const user = userEvent.setup();
        const auth = renderLocked({ unlock: vi.fn<AuthContextValue["unlock"]>().mockResolvedValue(false) });

        await user.type(getPasswordInput(), "wrong{Enter}");

        expect(auth.signout).toHaveBeenCalledTimes(1);
    });

    it("disables the confirm button while the password is being checked", async () => {
        const user = userEvent.setup();
        let resolveUnlock!: (isValid: boolean) => void;
        renderLocked({ unlock: () => new Promise<boolean>((resolve) => { resolveUnlock = resolve; }) });

        await user.type(getPasswordInput(), "S3cret!pass");
        const confirmButton = screen.getByRole("button", { name: "Confirm" });
        await user.click(confirmButton);

        expect(confirmButton).toBeDisabled();

        resolveUnlock(true);
        expect(await screen.findByRole("button", { name: "Confirm" })).toBeEnabled();
    });
});
