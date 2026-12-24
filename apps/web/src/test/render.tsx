import { ContextType, ReactElement, ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { render, RenderOptions, RenderResult } from "@testing-library/react";
import { vi } from "vitest";

import { ThemeProvider, ToastProvider } from "@/contexts";
import i18n from "@/i18n";

import { AuthContext } from "@/modules/auth/context/AuthContext";

export type AuthContextValue = NonNullable<ContextType<typeof AuthContext>>;

/** Auth context of an authenticated, unlocked user; override only what the test is about. */
export const makeAuthValue = (overrides: Partial<AuthContextValue> = {}): AuthContextValue => ({
    acknowledgeRecoveryKey: vi.fn<AuthContextValue["acknowledgeRecoveryKey"]>(),
    changePassword: vi.fn<AuthContextValue["changePassword"]>().mockResolvedValue({ success: true }),
    isAuthenticated: true,
    isLocked: false,
    isReady: true,
    pendingRecoveryKey: null,
    recover: vi.fn<AuthContextValue["recover"]>().mockResolvedValue({ success: true }),
    recoveryKeyCreatedAt: null,
    replaceRecoveryKey: vi.fn<AuthContextValue["replaceRecoveryKey"]>().mockResolvedValue({ success: true }),
    signin: vi.fn<AuthContextValue["signin"]>().mockResolvedValue({ success: true }),
    signout: vi.fn<AuthContextValue["signout"]>(),
    signup: vi.fn<AuthContextValue["signup"]>().mockResolvedValue({ success: true }),
    unlock: vi.fn<AuthContextValue["unlock"]>().mockResolvedValue(true),
    userKey: null,
    ...overrides,
});

/** Renders the current pathname so tests can assert on navigations without spying on the router. */
export const LocationDisplay = () => {
    const location = useLocation();

    return (<output data-testid="location">{location.pathname}</output>);
};

/** Router-only wrapper for `renderHook`, mounting the hook under the app's `/:locale/*` route shape. */
export const createRouterWrapper = (initialPath: string, routePath = "/:locale/*") => (
    ({ children }: { readonly children: ReactNode }) => (
        <MemoryRouter initialEntries={[initialPath]}>
            <Routes>
                <Route path={routePath} element={children} />
            </Routes>
            <LocationDisplay />
        </MemoryRouter>
    )
);

type ProvidersOptions = {
    /** Auth context value; defaults to `makeAuthValue()`. */
    readonly auth?: AuthContextValue;
    /** Initial URL, always locale-prefixed like the app (`/:locale/...`). Defaults to `/en`. */
    readonly route?: string;
    /** History state of the initial entry (e.g. `{ from }` set by ProtectedRoute). */
    readonly routeState?: unknown;
};

type ProvidersProps =
    & ProvidersOptions
    & { readonly children: ReactNode };

/**
 * Same global providers the app uses around a page (theme, toasts, auth, i18n, router with the `/:locale` prefix).
 * The auth context is a plain value so tests control it instead of going through AuthProvider's network calls.
 */
export const TestProviders = ({ auth = makeAuthValue(), children, route = "/en", routeState }: ProvidersProps) => (
    <ThemeProvider>
        <ToastProvider>
            <AuthContext.Provider value={auth}>
                <I18nextProvider i18n={i18n}>
                    <MemoryRouter initialEntries={[routeState === undefined ? route : { pathname: route, state: routeState }]}>
                        <Routes>
                            <Route path="/:locale/*" element={children} />
                            <Route path="*" element={null} />
                        </Routes>
                        <LocationDisplay />
                    </MemoryRouter>
                </I18nextProvider>
            </AuthContext.Provider>
        </ToastProvider>
    </ThemeProvider>
);

const ensurePortalRoot = () => {
    if (!document.getElementById("portals")) {
        const portalRoot = document.createElement("div");
        portalRoot.id = "portals";
        document.body.appendChild(portalRoot);
    }
};

export const renderWithProviders = (
    ui: ReactElement,
    { auth, route = "/en", routeState, ...renderOptions }: ProvidersOptions & Omit<RenderOptions, "wrapper"> = {},
): RenderResult => {
    ensurePortalRoot();
    // LocaleLayout does this in the app; resources are bundled so the switch is synchronous.
    i18n.changeLanguage(route.split("/")[1] || "en");

    return (render(ui, {
        wrapper: ({ children }) => (<TestProviders auth={auth} route={route} routeState={routeState}>{children}</TestProviders>),
        ...renderOptions,
    }));
};
