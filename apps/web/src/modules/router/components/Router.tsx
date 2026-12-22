import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";

import { DEFAULT_LOCALE } from "@/i18n/languages";
import { Layout } from "@/layout";
import {
    Auth,
    AuthMode,
    Dictionary,
    Home,
    NotFound,
    Preparations,
    Settings,
    WorkspaceCreator,
} from "@/views";

import { useLocalePath } from "../hooks";
import { LocaleLayout } from "../layouts";

import { ProtectedRoute } from "./ProtectedRoute";

const PROTECTED_ROUTES = {
    withLayout: [
        { path: "home", element: <Home /> },
        { path: "preparations/*", element: <Preparations /> },
        { path: "dictionary", element: <Dictionary /> },
		{ path: "settings", element: <Settings /> },
        { path: "*", element: <NotFound /> },
    ],
    withoutLayout: [
        { path: "workspace", element: <WorkspaceCreator /> },
    ],
};

const UNPROTECTED_ROUTES = [
    { path: "auth", element: <Auth /> },
];

type AuthRedirectProps = {
    readonly mode: AuthMode;
};
/** Old sign in / sign up / recovery URLs: keeps the history state (the `from` set by ProtectedRoute). */
const AuthRedirect = ({ mode }: AuthRedirectProps) => {
    const location = useLocation();
    const localePath = useLocalePath();

    return (<Navigate to={`${localePath("auth")}?mode=${mode}`} state={location.state} replace />);
};
const LEGACY_AUTH_ROUTES: Array<{ readonly mode: AuthMode; readonly path: string; }> = [
    { mode: "signin", path: "signin" },
    { mode: "signup", path: "signup" },
    { mode: "recover", path: "recover" },
];

export const Router = () => (
    <BrowserRouter>
        <Routes>

            {/*
                Redirections
                / → /en
            */}
            <Route
                path="/"
                element={<Navigate to={`/${DEFAULT_LOCALE}`} replace />}
            />
            {/* /signin, /signup → /en/auth?mode=… (no locale param: useLocalePath falls back to the default one) */}
            <Route
                path="/signin"
                element={<AuthRedirect mode="signin" />}
            />
            <Route
                path="/signup"
                element={<AuthRedirect mode="signup" />}
            />

            {/* /:locale */}
            <Route path=":locale" element={<LocaleLayout />}>

                {/* ---------------- PUBLIC ---------------- */}
                {UNPROTECTED_ROUTES.map(route => (
                    <Route
                        key={route.path}
                        path={route.path}
                        element={route.element}
                    />
                ))}
                {LEGACY_AUTH_ROUTES.map(route => (
                    <Route
                        key={route.path}
                        path={route.path}
                        element={<AuthRedirect mode={route.mode} />}
                    />
                ))}

                {/* -------- PROTECTED (no layout) -------- */}
                {PROTECTED_ROUTES.withoutLayout.map(route => (
                    <Route
                        key={route.path}
                        path={route.path}
                        element={
                            <ProtectedRoute>
                                {route.element}
                            </ProtectedRoute>
                        }
                    />
                ))}

                {/* -------- PROTECTED (with layout) ------- */}
                <Route
                    element={
                        <ProtectedRoute>
                            <Layout />
                        </ProtectedRoute>
                    }
                >
                    <Route index element={<Navigate to="home" replace />} />

                    {PROTECTED_ROUTES.withLayout.map(route => (
                        <Route
                            key={route.path}
                            path={route.path}
                            element={route.element}
                        />
                    ))}
                </Route>

            </Route>
        </Routes>
    </BrowserRouter>
);
