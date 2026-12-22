import { ChangeEvent, KeyboardEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Button, FormActions, Input, SecureInput } from "@/components";
import { UnAuthLayout } from "@/layout";
import { useAuth } from "@/modules/auth";
import { useLocaleNavigate, useLocalePath } from "@/modules/router";
import { checkPasswordPolicy, parseRecoveryKey } from "@/utils";

import "./recovery.scss";

const INVALID_RECOVERY_KEY_ERROR_CODE = "invalid_recovery_key";
const PASSWORD_MISMATCH_ERROR_CODE = "password_mismatch";

type FieldErrors = {
	readonly confirmation: string | null;
	readonly newPassword: string | null;
	readonly recoveryKey: string | null;
};
const NO_FIELD_ERRORS: FieldErrors = { confirmation: null, newPassword: null, recoveryKey: null };

/**
 * Forgotten password (`/:locale/recover`): the recovery key opens the data key in the browser, which is wrapped again
 * with the new password and a new recovery key. Neither the key nor the password is ever sent.
 */
export const Recovery = () => {
	const [confirmation, setConfirmation] = useState("");
	const [email, setEmail] = useState("");
	const [errorCode, setErrorCode] = useState<string | null>(null);
	const [fieldErrors, setFieldErrors] = useState<FieldErrors>(NO_FIELD_ERRORS);
	const [isPending, setIsPending] = useState(false);
	const [newPassword, setNewPassword] = useState("");
	const [recoveryKey, setRecoveryKey] = useState("");

	const { recover } = useAuth();
	const navigate = useLocaleNavigate();
	const localePath = useLocalePath();
	const { t } = useTranslation();

	const canSubmit = email !== "" && recoveryKey !== "" && newPassword !== "" && confirmation !== "";

	const onSubmit = async () => {
		if (!canSubmit || isPending) {
			return;
		}

		setErrorCode(null);
		const errors: FieldErrors = {
			confirmation: newPassword === confirmation ? null : PASSWORD_MISMATCH_ERROR_CODE,
			newPassword: checkPasswordPolicy(newPassword, email),
			recoveryKey: parseRecoveryKey(recoveryKey) ? null : INVALID_RECOVERY_KEY_ERROR_CODE,
		};
		setFieldErrors(errors);
		if (errors.confirmation || errors.newPassword || errors.recoveryKey) {
			return;
		}

		setIsPending(true);
		const outcome = await recover(email.trim(), recoveryKey, newPassword);
		setIsPending(false);
		if (!outcome.success) {
			setErrorCode(outcome.message);
			return;
		}

		// The new recovery key is shown by RecoveryKeyModal on the protected pages
		navigate("/");
	};
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Enter") {
			onSubmit();
		}
	};
	const onChange = (setter: (value: string) => void) => (e: ChangeEvent<HTMLInputElement>) => setter(e.target.value);

	return (
		<UnAuthLayout>
			<div className="recovery">
				<h2>{t("auth.recovery.title")}</h2>
				<p>{t("auth.recovery.explanations")}</p>
				<div className="recovery__field">
					<label htmlFor="recovery-email">{t("auth.email.label")}</label>
					<Input
						autoComplete="username"
						id="recovery-email"
						name="email"
						onChange={onChange(setEmail)}
						onKeyDown={onKeyDown}
						placeholder={t("auth.email.placeholder")}
						type="email"
						value={email}
					/>
				</div>
				<div className="recovery__field">
					<label htmlFor="recovery-key">{t("auth.recovery.recoveryKey")}</label>
					<Input
						autoComplete="off"
						id="recovery-key"
						name="recovery-key"
						onChange={onChange(setRecoveryKey)}
						onKeyDown={onKeyDown}
						placeholder={t("auth.recovery.recoveryKeyPlaceholder")}
						spellCheck={false}
						type="text"
						value={recoveryKey}
					/>
					{fieldErrors.recoveryKey && (
						<p className="recovery__error">{t(`auth.errors.${fieldErrors.recoveryKey}`)}</p>
					)}
				</div>
				<div className="recovery__field">
					<label htmlFor="recovery-new-password">{t("auth.recovery.newPassword")}</label>
					<SecureInput
						autoComplete="new-password"
						id="recovery-new-password"
						name="new-password"
						onChange={onChange(setNewPassword)}
						onKeyDown={onKeyDown}
						value={newPassword}
					/>
					{fieldErrors.newPassword && (
						<p className="recovery__error">{t(`auth.errors.${fieldErrors.newPassword}`)}</p>
					)}
				</div>
				<div className="recovery__field">
					<label htmlFor="recovery-confirm-password">{t("auth.recovery.confirmPassword")}</label>
					<SecureInput
						autoComplete="new-password"
						id="recovery-confirm-password"
						name="confirm-password"
						onChange={onChange(setConfirmation)}
						onKeyDown={onKeyDown}
						value={confirmation}
					/>
					{fieldErrors.confirmation && (
						<p className="recovery__error">{t(`auth.errors.${fieldErrors.confirmation}`)}</p>
					)}
				</div>
				<p className="recovery__warning">{t("auth.dataLossWarning")}</p>
				{errorCode && (
					<p className="recovery__error error-msg" role="alert">
						{t(`auth.errors.${errorCode}`, { defaultValue: t("auth.errors.unknown") })}
					</p>
				)}
				<FormActions>
					<Button
						disabled={!canSubmit}
						isPending={isPending}
						label={t("auth.recovery.submit")}
						onClick={onSubmit}
					/>
				</FormActions>
			</div>
			<Link
				className="recovery__link"
				to={localePath("signin")}
			>
				<span>{t("auth.recovery.backToSignin")}</span>
			</Link>
		</UnAuthLayout>
	);
};
