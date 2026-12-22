import { useSearchParams } from "react-router";

import { Logo, Modal } from "@/components";

import { Recovery } from "../recovery";
import { AUTH_MODES, AuthMode, Signin, Signup } from "../unauth";

import "./auth.scss";

const DEFAULT_AUTH_MODE: AuthMode = "signin";

const parseAuthMode = (value: string | null): AuthMode => (
    (AUTH_MODES as ReadonlyArray<string>).includes(value ?? "")
        ? value as AuthMode
        : DEFAULT_AUTH_MODE
);

// Stable reference: Modal re-binds its Escape listener whenever onClose changes
const noop = () => undefined;

/** The only unauthenticated page (`/:locale/auth?mode=signin|signup|recover`): a modal that cannot be closed, on an empty veil. */
export const Auth = () => {
    const [searchParams] = useSearchParams();
    const mode = parseAuthMode(searchParams.get("mode"));

    return (
        <div className="auth-page">
            <Modal
                isOpen
                onClose={noop}
                persistant
                width="50%"
            >
                <div className="auth">
                    <div className="auth__header">
                        <Logo size={32} />
                    </div>
                    {mode === "signin" && (<Signin />)}
                    {mode === "signup" && (<Signup />)}
                    {mode === "recover" && (<Recovery />)}
                </div>
            </Modal>
        </div>
    );
};
