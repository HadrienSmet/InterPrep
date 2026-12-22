import { useLocation } from "react-router";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { makeAuthValue, renderWithProviders } from "@/test/render";

import { Auth } from "./Auth";

/** LocationDisplay only shows the pathname; the mode lives in the query string. */
const SearchDisplay = () => {
    const location = useLocation();

    return (<output data-testid="search">{location.search}</output>);
};

const renderAuth = (route: string, routeState?: unknown) => {
    const auth = makeAuthValue({ isAuthenticated: false });
    renderWithProviders(<><Auth /><SearchDisplay /></>, { auth, route, routeState });

    return (auth);
};

const signinHeading = () => screen.queryByRole("heading", { name: "Sign in" });
const signupHeading = () => screen.queryByRole("heading", { name: "Sign up" });
const recoveryHeading = () => screen.queryByRole("heading", { name: "Forgotten password" });

describe("Auth", () => {
    it("shows the sign in form without a mode", () => {
        renderAuth("/en/auth");

        expect(signinHeading()).toBeInTheDocument();
        expect(signupHeading()).not.toBeInTheDocument();
        expect(recoveryHeading()).not.toBeInTheDocument();
    });

    it.each([
        ["signin", signinHeading],
        ["signup", signupHeading],
        ["recover", recoveryHeading],
    ])("shows the form of the mode %s", (mode, heading) => {
        renderAuth(`/en/auth?mode=${mode}`);

        expect(heading()).toBeInTheDocument();
    });

    it("falls back to sign in for an unknown mode", () => {
        renderAuth("/en/auth?mode=delete-everything");

        expect(signinHeading()).toBeInTheDocument();
    });

    it("switches between the modes inside the modal and reflects them in the URL", async () => {
        const user = userEvent.setup();
        renderAuth("/en/auth");

        await user.click(screen.getByRole("link", { name: "Create an account" }));
        expect(signupHeading()).toBeInTheDocument();
        expect(screen.getByTestId("search")).toHaveTextContent("?mode=signup");

        await user.click(screen.getByRole("link", { name: "I already have an account" }));
        expect(signinHeading()).toBeInTheDocument();
        expect(screen.getByTestId("search")).toHaveTextContent("?mode=signin");

        await user.click(screen.getByRole("link", { name: "Forgot your password?" }));
        expect(recoveryHeading()).toBeInTheDocument();
        expect(screen.getByTestId("search")).toHaveTextContent("?mode=recover");

        await user.click(screen.getByRole("link", { name: "Back to sign in" }));
        expect(signinHeading()).toBeInTheDocument();
        expect(screen.getByTestId("search")).toHaveTextContent("?mode=signin");
        expect(screen.getByTestId("location")).toHaveTextContent(/^\/en\/auth$/);
    });

    it("keeps the page ProtectedRoute redirected from across mode switches", async () => {
        const user = userEvent.setup();
        const auth = renderAuth("/fr/auth", { from: { pathname: "/fr/dictionary", search: "?t=term-1" } });

        await user.click(screen.getByRole("link", { name: "Me créer un compte" }));
        await user.click(screen.getByRole("link", { name: "J'ai déjà un compte" }));
        await user.type(screen.getByLabelText("Email"), "interpreter@mail.com");
        await user.type(screen.getByLabelText("Mot de passe"), "a long enough passphrase{Enter}");

        expect(auth.signin).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/dictionary$/));
    });

    it("renders only the modal: no header, footer or app navigation", () => {
        renderAuth("/en/auth");

        expect(screen.queryByRole("banner")).not.toBeInTheDocument();
        expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
        expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
        expect(document.querySelector(".modal .logo")).toBeInTheDocument();
    });

    it("cannot be closed with Escape or a click on the overlay", async () => {
        const user = userEvent.setup();
        renderAuth("/en/auth");

        await user.keyboard("{Escape}");
        await user.click(document.querySelector(".modal-overlay")!);

        expect(signinHeading()).toBeInTheDocument();
    });
});
