import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, Mock, vi } from "vitest";

import { makeAuthValue, renderWithProviders } from "@/test/render";

import { Signin, Signup } from "./UnAuth";

const VALID_EMAIL = "interpreter@mail.com";
const STRONG_PASSWORD = "a long enough passphrase";

describe("UnAuth forms", () => {
    let fetchMock: Mock;

    beforeEach(() => {
        // The forms delegate every request to AuthProvider (mocked here): they must never call the API themselves
        fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
    });

    describe("Signin", () => {
        it("switches to the recovery mode for a forgotten password", () => {
            renderWithProviders(<Signin />, { auth: makeAuthValue({ isAuthenticated: false }), route: "/fr/auth" });

            expect(screen.getByRole("link", { name: "Mot de passe oublié ?" })).toHaveAttribute("href", "/fr/auth?mode=recover");
        });

        it("focuses the first empty field instead of signing in", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            renderWithProviders(<Signin />, { auth, route: "/en/auth" });

            await user.click(screen.getByRole("button", { name: "Log in" }));
            expect(screen.getByLabelText("Email")).toHaveFocus();

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.click(screen.getByRole("button", { name: "Log in" }));
            expect(screen.getByLabelText("Password")).toHaveFocus();

            expect(auth.signin).not.toHaveBeenCalled();
        });

        it("signs in through AuthProvider with the email and password, then goes home", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            renderWithProviders(<Signin />, { auth, route: "/fr/auth" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Mot de passe"), "short{Enter}");

            await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/$/));
            // No policy on sign in: existing shorter passwords keep working
            expect(auth.signin).toHaveBeenCalledWith(VALID_EMAIL, "short");
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("goes back to the page ProtectedRoute redirected from after signing in", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            renderWithProviders(<Signin />, {
                auth,
                route: "/fr/auth",
                routeState: { from: { pathname: "/fr/dictionary", search: "?t=term-1" } },
            });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Mot de passe"), `${STRONG_PASSWORD}{Enter}`);

            await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/dictionary$/));
        });

        it.each([
            ["en", "Wrong credentials"],
            ["fr", "Identifiants incorrects"],
        ])("shows the translated error and stays on the page when credentials are wrong (%s)", async (locale, message) => {
            const user = userEvent.setup();
            const auth = makeAuthValue({
                isAuthenticated: false,
                signin: vi.fn().mockResolvedValue({ message: "wrong_credentials", success: false }),
            });
            renderWithProviders(<Signin />, { auth, route: `/${locale}/auth` });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText(locale === "en" ? "Password" : "Mot de passe"), "nope{Enter}");

            expect(await screen.findByText(message)).toBeInTheDocument();
            expect(screen.getByTestId("location")).toHaveTextContent(`/${locale}/auth`);
        });

        it("shows a generic error instead of a raw i18n key for an unmapped error code", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({
                isAuthenticated: false,
                signin: vi.fn().mockResolvedValue({ message: "access_denied", success: false }),
            });
            renderWithProviders(<Signin />, { auth, route: "/en/auth" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), "nope{Enter}");

            expect(await screen.findByText("Something went wrong, please try again")).toBeInTheDocument();
            expect(screen.queryByText(/auth\.errors/)).not.toBeInTheDocument();
        });

        it("switches to the sign up mode in the current locale", () => {
            renderWithProviders(<Signin />, { route: "/fr/auth" });

            expect(screen.getByRole("link", { name: "Me créer un compte" })).toHaveAttribute("href", "/fr/auth?mode=signup");
        });
    });

    describe("Signup", () => {
        it("flags an invalid email when the field loses focus", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: "/en/auth?mode=signup" });

            await user.type(screen.getByLabelText("Email"), "not-an-email");
            await user.tab();

            expect(screen.getByText("Email must be a valid mail adress")).toBeInTheDocument();
        });

        it("lists the password policy and warns that a lost password and recovery key lose the documents", () => {
            renderWithProviders(<Signup />, { route: "/en/auth?mode=signup" });

            expect(screen.getByText("A valid password:")).toBeInTheDocument();
            expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
                "has between 12 and 128 characters (a sentence is easy to remember)",
                "is different from your email",
            ]);
            expect(screen.getByText(/your documents cannot be recovered/)).toBeInTheDocument();
        });

        it.each([
            ["en", "Password", "eleven char", "Your password must have at least 12 characters"],
            ["fr", "Mot de passe", "eleven char", "Votre mot de passe doit contenir au moins 12 caractères"],
            ["en", "Password", "x".repeat(129), "Your password must have at most 128 characters"],
            ["fr", "Mot de passe", "x".repeat(129), "Votre mot de passe doit contenir au plus 128 caractères"],
            ["en", "Password", VALID_EMAIL, "Your password must be different from your email"],
            ["fr", "Mot de passe", VALID_EMAIL, "Votre mot de passe doit être différent de votre email"],
        ])("shows the policy error when the password loses focus (%s, %s)", async (locale, label, password, message) => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: `/${locale}/auth?mode=signup` });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.click(screen.getByLabelText(label));
            await user.paste(password);
            await user.tab();

            expect(screen.getByText(message)).toBeInTheDocument();
        });

        it("hides the validation messages once the inputs are valid", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: "/en/auth?mode=signup" });

            await user.type(screen.getByLabelText("Password"), "short");
            await user.tab();
            expect(screen.getByText("Your password must have at least 12 characters")).toBeInTheDocument();

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.clear(screen.getByLabelText("Password"));
            await user.type(screen.getByLabelText("Password"), STRONG_PASSWORD);
            await user.tab();

            expect(screen.queryByText("Email must be a valid mail adress")).not.toBeInTheDocument();
            expect(screen.queryByText("Your password must have at least 12 characters")).not.toBeInTheDocument();
        });

        it("does not sign up while the email has not been validated", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            renderWithProviders(<Signup />, { auth, route: "/en/auth?mode=signup" });

            await user.click(screen.getByRole("button", { name: "Create my account" }));

            expect(auth.signup).not.toHaveBeenCalled();
            expect(screen.getByLabelText("Email")).toHaveFocus();
        });

        it("does not sign up with a password breaking the policy", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            renderWithProviders(<Signup />, { auth, route: "/en/auth?mode=signup" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.tab();
            await user.click(screen.getByRole("button", { name: "Create my account" }));

            expect(auth.signup).not.toHaveBeenCalled();
            expect(screen.getByLabelText("Password")).toHaveFocus();
            expect(screen.getByText("Your password must have at least 12 characters")).toBeInTheDocument();
        });

        it("creates the account through AuthProvider with valid inputs and goes home", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            renderWithProviders(<Signup />, { auth, route: "/en/auth?mode=signup" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), STRONG_PASSWORD);
            await user.tab();
            await user.click(screen.getByRole("button", { name: "Create my account" }));

            await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/en\/$/));
            expect(auth.signup).toHaveBeenCalledWith(VALID_EMAIL, STRONG_PASSWORD);
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("explains that the email is already used", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({
                isAuthenticated: false,
                signup: vi.fn().mockResolvedValue({ message: "already_exists", success: false }),
            });
            renderWithProviders(<Signup />, { auth, route: "/en/auth?mode=signup" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), STRONG_PASSWORD);
            await user.tab();
            await user.click(screen.getByRole("button", { name: "Create my account" }));

            expect(await screen.findByText("An other account already uses that email adress")).toBeInTheDocument();
            expect(screen.getByTestId("location")).toHaveTextContent("/en/auth");
        });
    });
});
