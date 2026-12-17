import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, Mock, vi } from "vitest";

import { makeAuthValue, renderWithProviders } from "@/test/render";
import { getAccessToken, LOCAL_STORAGE, setAccessToken } from "@/utils";

import { Signin, Signup } from "./UnAuth";

const API_URL = "https://api.test";
const VALID_EMAIL = "interpreter@mail.com";
const STRONG_PASSWORD = "Str0ng!pass";

type FetchMock = Mock<(input: string, init: RequestInit) => Promise<Response>>;

const tokensResponse = () => new Response(JSON.stringify({
    access_token: "access",
    user: { cryptoSalt: "c2FsdA==", email: VALID_EMAIL, id: "user-1" },
}), { status: 201 });
const errorResponse = (code: string, status: number) => new Response(
    JSON.stringify({ error: "Error", message: code, statusCode: status }),
    { status },
);

describe("UnAuth forms", () => {
    let fetchMock: FetchMock;

    beforeEach(() => {
        vi.stubEnv("VITE_API_URL", API_URL);
        fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        setAccessToken(null);
    });

    describe("Signin", () => {
        it("focuses the first empty field instead of calling the API", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signin />, { route: "/en/signin" });

            await user.click(screen.getByRole("button", { name: "Log in" }));
            expect(screen.getByLabelText("Email")).toHaveFocus();

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.click(screen.getByRole("button", { name: "Log in" }));
            expect(screen.getByLabelText("Password")).toHaveFocus();

            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("keeps the access token in memory (not localStorage), unlocks the key with the password and goes home", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            fetchMock.mockResolvedValue(tokensResponse());
            renderWithProviders(<Signin />, { auth, route: "/fr/signin" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Mot de passe"), `${STRONG_PASSWORD}{Enter}`);

            await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/$/), { timeout: 5000 });
            expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/auth/signin`, expect.objectContaining({
                body: JSON.stringify({ email: VALID_EMAIL, password: STRONG_PASSWORD }),
                credentials: "include",
                method: "POST",
            }));
            expect(getAccessToken()).toBe("access");
            expect(localStorage.getItem("authToken")).toBeNull();
            expect(localStorage.getItem("authRefresh")).toBeNull();
            expect(localStorage.getItem(LOCAL_STORAGE.cryptoSalt)).toBe("c2FsdA==");
            expect(auth.signin).toHaveBeenCalledWith(STRONG_PASSWORD);
        });

        it("goes back to the page ProtectedRoute redirected from after signing in", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            fetchMock.mockResolvedValue(tokensResponse());
            renderWithProviders(<Signin />, {
                auth,
                route: "/fr/signin",
                routeState: { from: { pathname: "/fr/dictionary", search: "?t=term-1" } },
            });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Mot de passe"), `${STRONG_PASSWORD}{Enter}`);

            await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/dictionary$/), { timeout: 5000 });
        });

        it.each([
            ["a validation error (message array)", new Response(JSON.stringify({ error: "Bad Request", message: ["email must be an email"], statusCode: 400 }), { status: 400 })],
            ["an unmapped error code", new Response(JSON.stringify({ error: "Forbidden", message: "access_denied", statusCode: 403 }), { status: 403 })],
            ["a non-JSON error body", new Response("<html>502 Bad Gateway</html>", { status: 502 })],
        ])("shows a generic error instead of a raw i18n key for %s", async (_label, response) => {
            const user = userEvent.setup();
            fetchMock.mockResolvedValue(response);
            renderWithProviders(<Signin />, { route: "/en/signin" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), "nope{Enter}");

            expect(await screen.findByText("Something went wrong, please try again")).toBeInTheDocument();
            expect(screen.queryByText(/auth\.errors/)).not.toBeInTheDocument();
        });

        it("shows the translated server error when credentials are wrong", async () => {
            const user = userEvent.setup();
            fetchMock.mockResolvedValue(errorResponse("wrong_credentials", 401));
            renderWithProviders(<Signin />, { route: "/en/signin" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), "nope{Enter}");

            expect(await screen.findByText("Wrong credentials")).toBeInTheDocument();
            // Wrong credentials are not an expired token: no refresh attempt
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId("location")).toHaveTextContent("/en/signin");
            expect(getAccessToken()).toBeNull();
        });

        it("links to the sign-up page in the current locale", () => {
            renderWithProviders(<Signin />, { route: "/fr/signin" });

            expect(screen.getByRole("link", { name: "Me créer un compte" })).toHaveAttribute("href", "/fr/signup");
        });
    });

    describe("Signup", () => {
        it("flags an invalid email when the field loses focus", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: "/en/signup" });

            await user.type(screen.getByLabelText("Email"), "not-an-email");
            await user.tab();

            expect(screen.getByText("Email must be a valid mail adress")).toBeInTheDocument();
        });

        it("lists the password requirements when the password is too weak", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: "/en/signup" });

            await user.type(screen.getByLabelText("Password"), "weakpass");
            await user.tab();

            expect(screen.getByText("A valid password requires:")).toBeInTheDocument();
            expect(screen.getAllByRole("listitem")).toHaveLength(5);
        });

        it("hides the validation messages once the inputs are valid", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: "/en/signup" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), STRONG_PASSWORD);
            await user.tab();

            expect(screen.queryByText("Email must be a valid mail adress")).not.toBeInTheDocument();
            expect(screen.queryByText("A valid password requires:")).not.toBeInTheDocument();
        });

        it("does not call the API while a field has not been validated", async () => {
            const user = userEvent.setup();
            renderWithProviders(<Signup />, { route: "/en/signup" });

            await user.click(screen.getByRole("button", { name: "Create my account" }));

            expect(fetchMock).not.toHaveBeenCalled();
            expect(screen.getByLabelText("Email")).toHaveFocus();
        });

        it("creates the account and signs in with valid inputs", async () => {
            const user = userEvent.setup();
            const auth = makeAuthValue({ isAuthenticated: false });
            fetchMock.mockResolvedValue(tokensResponse());
            renderWithProviders(<Signup />, { auth, route: "/en/signup" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), STRONG_PASSWORD);
            await user.tab();
            await user.click(screen.getByRole("button", { name: "Create my account" }));

            await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/en\/$/), { timeout: 5000 });
            expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/auth/signup`);
            expect(auth.signin).toHaveBeenCalledWith(STRONG_PASSWORD);
        });

        it("explains that the email is already used", async () => {
            const user = userEvent.setup();
            fetchMock.mockResolvedValue(errorResponse("already_exists", 409));
            renderWithProviders(<Signup />, { route: "/en/signup" });

            await user.type(screen.getByLabelText("Email"), VALID_EMAIL);
            await user.type(screen.getByLabelText("Password"), STRONG_PASSWORD);
            await user.tab();
            await user.click(screen.getByRole("button", { name: "Create my account" }));

            expect(await screen.findByText("An other account already uses that email adress")).toBeInTheDocument();
        });
    });
});
