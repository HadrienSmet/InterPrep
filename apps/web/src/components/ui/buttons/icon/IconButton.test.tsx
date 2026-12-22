import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/render";

import { IconButton } from "./IconButton";

const TITLE = "Download";

const renderButton = (onClick = vi.fn(), disabled = false) => {
    renderWithProviders(
        <IconButton
            disabled={disabled}
            onClick={onClick}
            title={TITLE}
        >
            <svg />
        </IconButton>,
        { route: "/en" },
    );

    return ({ button: screen.getByRole("button", { name: TITLE }), onClick });
};
const getTooltip = () => document.querySelector(".tooltip");

describe("IconButton", () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("is named by its title, without a native title tooltip", () => {
        const { button } = renderButton();

        expect(button).toHaveAccessibleName(TITLE);
        expect(button).not.toHaveAttribute("title");
    });

    it("shows its title in a custom tooltip after a hover delay, and hides it on leave", () => {
        const { button } = renderButton();

        fireEvent.mouseEnter(button);
        expect(getTooltip()).toBeNull();

        act(() => vi.advanceTimersByTime(400));
        expect(getTooltip()).toHaveTextContent(TITLE);

        fireEvent.mouseLeave(button);
        expect(getTooltip()).toBeNull();
    });

    it("shows the tooltip on a disabled button too (it often explains why it is disabled)", () => {
        const { button } = renderButton(vi.fn(), true);

        fireEvent.mouseEnter(button);
        act(() => vi.advanceTimersByTime(400));

        expect(button).toBeDisabled();
        expect(getTooltip()).toHaveTextContent(TITLE);
    });

    it("does not show the tooltip when the mouse leaves before the delay", () => {
        const { button } = renderButton();

        fireEvent.mouseEnter(button);
        act(() => vi.advanceTimersByTime(200));
        fireEvent.mouseLeave(button);
        act(() => vi.advanceTimersByTime(400));

        expect(getTooltip()).toBeNull();
    });

    it("shows the tooltip at once on keyboard focus and hides it on Escape", async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        renderButton();

        await user.tab();
        expect(getTooltip()).toHaveTextContent(TITLE);

        await user.keyboard("{Escape}");
        expect(getTooltip()).toBeNull();
    });

    it("hides the tooltip on click, and still calls onClick", async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        const { button, onClick } = renderButton();

        fireEvent.mouseEnter(button);
        act(() => vi.advanceTimersByTime(400));
        expect(getTooltip()).not.toBeNull();

        await user.click(button);

        expect(onClick).toHaveBeenCalledOnce();
        expect(getTooltip()).toBeNull();
    });
});
