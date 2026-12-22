import { PropsWithChildren } from "react";
import { Link, useLocation } from "react-router";

export const AUTH_MODES = ["signin", "signup", "recover"] as const;
export type AuthMode = typeof AUTH_MODES[number];

type AuthModeLinkProps =
    & {
        readonly className?: string;
        readonly mode: AuthMode;
    }
    & PropsWithChildren;

/**
 * Switches the auth page to another mode (same path, new `?mode=`, history push).
 * The history state is carried over so the `from` set by ProtectedRoute survives the switch.
 */
export const AuthModeLink = ({ children, className, mode }: AuthModeLinkProps) => {
    const location = useLocation();

    return (
        <Link
            className={className}
            state={location.state}
            to={{ search: `?mode=${mode}` }}
        >
            {children}
        </Link>
    );
};
