import { MemoryRouter, Route, Routes } from "react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { LocationDisplay } from "@/test/render";

import { LocaleLayout } from "./Locale";

const renderAt = (path: string) => render(
    <MemoryRouter initialEntries={[path]}>
        <Routes>
            <Route path="/:locale" element={<LocaleLayout />}>
                <Route path="signin" element={<p>signin page</p>} />
                <Route index element={<p>home page</p>} />
            </Route>
        </Routes>
        <LocationDisplay />
    </MemoryRouter>,
);

describe("LocaleLayout", () => {
    it("renders the child route for a supported locale and switches i18n to it", async () => {
        await i18n.changeLanguage("en");

        renderAt("/fr/signin");

        expect(screen.getByText("signin page")).toBeInTheDocument();
        await waitFor(() => expect(i18n.language).toBe("fr"));
    });

    it("redirects an unsupported locale to the default locale home", () => {
        const consoleError = vi.spyOn(console, "error");

        renderAt("/de/signin");

        expect(screen.getByTestId("location")).toHaveTextContent(/^\/en$/);
        expect(screen.getByText("home page")).toBeInTheDocument();
        // Hooks are called unconditionally, so the re-render after the redirect logs no hook-order error.
        expect(consoleError).not.toHaveBeenCalled();
    });
});
