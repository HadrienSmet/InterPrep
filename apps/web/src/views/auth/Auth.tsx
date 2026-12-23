import { useSearchParams } from "react-router";

import { Logo, Modal } from "@/components";
import { APP_NAME } from "@/constants";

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
                minWidth="0"
                persistant
                width="min(600px, 100%)"
            >
                <div className="auth">
                    <div className="auth__header">
                        <h1>
                            <Logo size={32} />
                            {APP_NAME}
                        </h1>
                    </div>
                    {mode === "signin" && (<Signin />)}
                    {mode === "signup" && (<Signup />)}
                    {mode === "recover" && (<Recovery />)}
                </div>
            </Modal>
        </div>
    );
};
