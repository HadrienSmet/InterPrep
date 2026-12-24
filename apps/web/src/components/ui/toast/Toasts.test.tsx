import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TOAST_DURATION, useToast } from "@/contexts";
import { renderWithProviders } from "@/test/render";

const Trigger = ({ message, type }: { readonly message: string; readonly type?: "error" | "success" }) => {
    const { showToast } = useToast();

    return (<button onClick={() => showToast({ message, type })}>show</button>);
};

describe("Toasts", () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("shows an error as an alert until it is closed", async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        renderWithProviders(<Trigger message="Could not save" />);

        await user.click(screen.getByRole("button", { name: "show" }));
        expect(screen.getByRole("alert")).toHaveTextContent("Could not save");

        await user.click(screen.getByRole("button", { name: "Close" }));
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows a success as a status", async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        renderWithProviders(<Trigger message="Saved" type="success" />);

        await user.click(screen.getByRole("button", { name: "show" }));
        // The test helper renders an <output> (role status) too: look the toast up by its text
        expect(screen.getByText("Saved").closest(".toast")).toHaveAttribute("role", "status");
    });

    it("disappears by itself after its duration", async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        renderWithProviders(<Trigger message="Could not save" />);

        await user.click(screen.getByRole("button", { name: "show" }));
        act(() => {
            // Margin: shouldAdvanceTime also moves the clock while the click runs
            vi.advanceTimersByTime(TOAST_DURATION - 500);
        });
        expect(screen.getByRole("alert")).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(500);
        });
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});
