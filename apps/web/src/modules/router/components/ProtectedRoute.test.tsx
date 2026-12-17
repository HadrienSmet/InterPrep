import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { AuthContextValue, LocationDisplay, makeAuthValue } from "@/test/render";

import { AuthContext } from "@/modules/auth/context/AuthContext";

import { ProtectedRoute } from "./ProtectedRoute";

// The protected tree loads workspaces etc.; only the guard itself is under test here.
vi.mock("@/modules/workspace", () => ({
    WorkspacesProvider: ({ children }: { readonly children: React.ReactNode }) => children,
    WorkspaceWrapper: ({ children }: { readonly children: React.ReactNode }) => children,
}));
vi.mock("@/modules/preparations", () => ({
    PreparationsProvider: ({ children }: { readonly children: React.ReactNode }) => children,
}));
vi.mock("@/modules/vocabulary", () => ({
    DictionaryProvider: ({ children }: { readonly children: React.ReactNode }) => children,
}));
vi.mock("@/modules/colorPanel", () => ({
    ColorPanelsProvider: ({ children }: { readonly children: React.ReactNode }) => children,
}));
vi.mock("@/modules/encryption", () => ({
    EncryptionMigrationIndicator: () => null,
}));
vi.mock("@/modules/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/modules/auth")>()),
    UnlockLayout: () => null,
}));

const SigninPage = () => {
    const location = useLocation();
    const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from;

    return (<p>signin page from {from ? `${from.pathname}${from.search}` : "nowhere"}</p>);
};

const renderAt = (path: string, auth: AuthContextValue) => render(
    <AuthContext.Provider value={auth}>
        <I18nextProvider i18n={i18n}>
            <MemoryRouter initialEntries={[path]}>
                <Routes>
                    <Route path="/:locale">
                        <Route path="signin" element={<SigninPage />} />
                        <Route path="dictionary" element={<ProtectedRoute><p>dictionary page</p></ProtectedRoute>} />
                    </Route>
                </Routes>
                <LocationDisplay />
            </MemoryRouter>
        </I18nextProvider>
    </AuthContext.Provider>,
);

describe("ProtectedRoute", () => {
    it("redirects an anonymous user to the signin page of the current locale, remembering the target", () => {
        renderAt("/fr/dictionary?t=term-1", makeAuthValue({ isAuthenticated: false }));

        expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/signin$/);
        expect(screen.getByText("signin page from /fr/dictionary?t=term-1")).toBeInTheDocument();
    });

    it("renders the page for an authenticated user", () => {
        renderAt("/en/dictionary", makeAuthValue());

        expect(screen.getByText("dictionary page")).toBeInTheDocument();
        expect(screen.getByTestId("location")).toHaveTextContent(/^\/en\/dictionary$/);
    });

    it("waits for the auth check before deciding", () => {
        renderAt("/en/dictionary", makeAuthValue({ isAuthenticated: false, isReady: false }));

        expect(screen.queryByText("dictionary page")).not.toBeInTheDocument();
        expect(screen.getByTestId("location")).toHaveTextContent(/^\/en\/dictionary$/);
    });
});
