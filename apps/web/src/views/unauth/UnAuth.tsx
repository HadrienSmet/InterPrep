import { ChangeEvent, KeyboardEvent, ReactNode, RefObject, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Location, useLocation, useNavigate } from "react-router";

import { Button, Input, SecureInput } from "@/components";
import { useAuth } from "@/modules/auth";
import { useLocaleNavigate } from "@/modules/router";
import { checkPasswordPolicy, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, PasswordPolicyError } from "@/utils";

import { AuthModeLink } from "./AuthModeLink";

import "./unauth.scss";

const EMAIL_REGEX = /^[\w-.]+@([\w-]+\.)+[\w-]{2,4}$/;
const PASSWORD_CONDITIONS_COUNT = 2;

type SigninLocationState = {
    readonly from?: Pick<Location, "pathname" | "search">;
} | null;

/** Path the user was going to before `ProtectedRoute` sent them to the auth page, if any. */
const getRedirectPath = (state: SigninLocationState): string | null => {
    const from = state?.from;

    if (!from || typeof from.pathname !== "string" || !from.pathname.startsWith("/")) {
        return (null);
    }

    return (`${from.pathname}${from.search ?? ""}`);
};

type UnAuthFormParams = {
    readonly email: string;
    readonly emailRef: RefObject<HTMLInputElement | null>;
    readonly errorMessage: string | undefined;
    readonly isEmailValid?: boolean | null;
    readonly isPending: boolean;
    readonly onEmailBlur?: () => void;
    readonly onEmailChange: (e: ChangeEvent<HTMLInputElement>) => void;
    readonly onPasswordBlur?: () => void;
    readonly onPasswordChange: (e: ChangeEvent<HTMLInputElement>) => void;
    readonly onSubmit: () => void;
    readonly password: string;
    /** Shown at the right of the password label (sign in: the forgotten password link) */
    readonly passwordAside?: ReactNode;
    readonly passwordError?: PasswordPolicyError | null;
    readonly passwordRef: RefObject<HTMLInputElement | null>;
    /** Sign up only: lists the password policy and warns that a lost password and recovery key lose the data */
    readonly showPasswordPolicy?: boolean;
    readonly submitLabel: string;
    readonly title: string;
};
const UnAuthForm = (props: UnAuthFormParams) => {
    const { i18n, t } = useTranslation();

    const passwordConditions = useMemo(() => {
        const output: Array<string> = [];

        for (let i = 0; i < PASSWORD_CONDITIONS_COUNT; i++) {
            output.push(t(`auth.password.requirements.conditions.${i}`, { max: PASSWORD_MAX_LENGTH, min: PASSWORD_MIN_LENGTH }));
        }

        return (output);
    }, [i18n.language]);

    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Enter") {
            props.onSubmit();
        }
    };

    return (
        <div className="unauth-form">
            <h2>{props.title}</h2>
            <div className="unauth-input">
                <label htmlFor="email">{t("auth.email.label")}</label>
                <Input
                    id="email"
                    name="email"
                    onBlur={props.onEmailBlur}
                    onChange={props.onEmailChange}
                    onKeyDown={onKeyDown}
                    placeholder={t("auth.email.placeholder")}
                    ref={props.emailRef}
                    type="text"
                    value={props.email}
                />
                {props.isEmailValid === false && (
                    <p>{t("auth.email.requirements.main")}</p>
                )}
            </div>
            <div className="unauth-input">
                <div className="unauth-input__label">
                    <label htmlFor="password">{t("auth.password.label")}</label>
                    {props.passwordAside}
                </div>
                <SecureInput
                    id="password"
                    name="password"
                    onBlur={props.onPasswordBlur}
                    onChange={props.onPasswordChange}
                    onKeyDown={onKeyDown}
                    placeholder={t("auth.password.placeholder")}
                    ref={props.passwordRef}
                    value={props.password}
                />
                {props.passwordError && (
                    <p>{t(`auth.errors.${props.passwordError}`)}</p>
                )}
                {props.showPasswordPolicy && (
                    <div className="unauth-input__hint">
                        <span>{t("auth.password.requirements.main")}</span>
                        <ul>
                            {passwordConditions.map((condition, i) => (
                                <li key={`condition-${i}`}>{condition}</li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
            {props.showPasswordPolicy && (
                <p className="unauth-warning">{t("auth.dataLossWarning")}</p>
            )}
            {props.errorMessage && (
                <p className="error-msg">{t(`auth.errors.${props.errorMessage}`, { defaultValue: t("auth.errors.unknown") })}</p>
            )}
            <Button
                className="unauth-submit"
                isPending={props.isPending}
                label={props.submitLabel}
                onClick={props.onSubmit}
                variant="filled"
            />
        </div>
    );
};

export const Signin = () => {
    const [email, setEmail] = useState("");
    const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
    const [isSigningIn, setIsSigningIn] = useState(false);
    const [password, setPassword] = useState("");

    const emailRef = useRef<HTMLInputElement>(null);
    const passwordRef = useRef<HTMLInputElement>(null);

    const auth = useAuth();
    const location = useLocation();
    const navigate = useLocaleNavigate();
    const navigateTo = useNavigate();
    const { t } = useTranslation();

    const onClick = async () => {
        setErrorMessage(undefined);
        if (email === "") {
            emailRef.current?.focus();
            return;
        }
        if (password === "") {
            passwordRef.current?.focus();
            return;
        }

        setIsSigningIn(true);
        const outcome = await auth.signin(email, password);
        setIsSigningIn(false);
        if (!outcome.success) {
            setErrorMessage(outcome.message);
            return;
        }

        const redirectPath = getRedirectPath(location.state as SigninLocationState);
        if (redirectPath) {
            navigateTo(redirectPath, { replace: true });
            return;
        }

        navigate("/");
    };

    return (
        <>
            <UnAuthForm
                email={email}
                emailRef={emailRef}
                errorMessage={errorMessage}
                isPending={isSigningIn}
                onEmailChange={(e) => setEmail(e.target.value)}
                onPasswordChange={(e) => setPassword(e.target.value)}
                onSubmit={onClick}
                password={password}
                passwordAside={(
                    <AuthModeLink
                        className="unauth-toggler unauth-toggler--small"
                        mode="recover"
                    >
                        <span>{t("auth.toRecovery")}</span>
                    </AuthModeLink>
                )}
                passwordRef={passwordRef}
                submitLabel={t("auth.signingIn")}
                title={t("auth.signin")}
            />
            <div className="unauth-footer">
                <AuthModeLink
                    className="unauth-toggler"
                    mode="signup"
                >
                    <span>{t("auth.toSignup")}</span>
                </AuthModeLink>
            </div>
        </>
    );
};

export const Signup = () => {
    const [email, setEmail] = useState("");
    const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
    const [isEmailValid, setIsEmailValid] = useState<boolean | null>(null);
    const [isSigningUp, setIsSigningUp] = useState(false);
    const [password, setPassword] = useState("");
    const [passwordError, setPasswordError] = useState<PasswordPolicyError | null>(null);

    const emailRef = useRef<HTMLInputElement>(null);
    const passwordRef = useRef<HTMLInputElement>(null);

    const { signup } = useAuth();
    const navigate = useLocaleNavigate();
    const { t } = useTranslation();

    const onSubmit = async () => {
        setErrorMessage(undefined);
        if (!isEmailValid) {
            emailRef.current?.focus();
            return;
        }
        const policyError = checkPasswordPolicy(password, email);
        setPasswordError(policyError);
        if (policyError) {
            passwordRef.current?.focus();
            return;
        }

        setIsSigningUp(true);
        const outcome = await signup(email, password);
        setIsSigningUp(false);
        if (!outcome.success) {
            setErrorMessage(outcome.message);
            return;
        }

        navigate("/");
    };
    const onEmailBlur = () => {
        if (EMAIL_REGEX.exec(email)) {
            setIsEmailValid(true);
            return;
        }

        setIsEmailValid(false);
    };
    const onPasswordBlur = () => {
        setPasswordError(checkPasswordPolicy(password, email));
    };

    return (
        <>
            <UnAuthForm
                email={email}
                emailRef={emailRef}
                errorMessage={errorMessage}
                isEmailValid={isEmailValid}
                isPending={isSigningUp}
                onEmailBlur={onEmailBlur}
                onEmailChange={(e) => setEmail(e.target.value)}
                onPasswordBlur={onPasswordBlur}
                onPasswordChange={(e) => setPassword(e.target.value)}
                onSubmit={onSubmit}
                password={password}
                passwordError={passwordError}
                passwordRef={passwordRef}
                showPasswordPolicy
                submitLabel={t("auth.signingUp")}
                title={t("auth.signup")}
            />
            <div className="unauth-footer">
                <AuthModeLink
                    className="unauth-toggler"
                    mode="signin"
                >
                    <span>{t("auth.toSignin")}</span>
                </AuthModeLink>
            </div>
        </>
    );
};
