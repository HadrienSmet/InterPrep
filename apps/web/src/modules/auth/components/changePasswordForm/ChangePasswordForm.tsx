import { ChangeEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, FormActions, Input, SecureInput } from "@/components";
import { checkPasswordPolicy, getUserEmail } from "@/utils";

import { useAuth } from "../../context";

import "./changePasswordForm.scss";

const WRONG_CREDENTIALS_ERROR_CODE = "wrong_credentials";
const PASSWORD_MISMATCH_ERROR_CODE = "password_mismatch";

/** Settings section: the data key is re-wrapped with the new password, the documents are not re-encrypted. */
export const ChangePasswordForm = () => {
	const [confirmation, setConfirmation] = useState("");
	const [currentPassword, setCurrentPassword] = useState("");
	const [errorCode, setErrorCode] = useState<string | null>(null);
	const [isDone, setIsDone] = useState(false);
	const [isPending, setIsPending] = useState(false);
	const [newPassword, setNewPassword] = useState("");

	const { changePassword } = useAuth();
	const { t } = useTranslation();

	const canSubmit = currentPassword !== "" && newPassword !== "" && confirmation !== "";

	const onChange = (setter: (value: string) => void) => (e: ChangeEvent<HTMLInputElement>) => {
		setter(e.target.value);
		setIsDone(false);
	};
	const onSubmit = async () => {
		setErrorCode(null);
		setIsDone(false);
		const policyError = checkPasswordPolicy(newPassword, getUserEmail() ?? "");
		if (policyError) {
			setErrorCode(policyError);
			return;
		}
		if (newPassword !== confirmation) {
			setErrorCode(PASSWORD_MISMATCH_ERROR_CODE);
			return;
		}

		setIsPending(true);
		const outcome = await changePassword(currentPassword, newPassword);
		setIsPending(false);
		if (!outcome.success) {
			setErrorCode(outcome.message);
			return;
		}

		setConfirmation("");
		setCurrentPassword("");
		setNewPassword("");
		setIsDone(true);
	};

	const errorMessage = errorCode === WRONG_CREDENTIALS_ERROR_CODE
		? t("settings.wrongCurrentPassword")
		: t(`auth.errors.${errorCode}`, { defaultValue: t("auth.errors.unknown") });

	return (
		<section className="change-password-form">
			<h3>{t("settings.password.title")}</h3>
			{/* Lets password managers attach the new password to the account */}
			<Input
				autoComplete="username"
				hidden
				name="username"
				readOnly
				type="email"
				value={getUserEmail() ?? ""}
			/>
			<div className="change-password-form__field">
				<label htmlFor="settings-current-password">{t("settings.password.current")}</label>
				<SecureInput
					autoComplete="current-password"
					id="settings-current-password"
					onChange={onChange(setCurrentPassword)}
					value={currentPassword}
				/>
			</div>
			<div className="change-password-form__field">
				<label htmlFor="settings-new-password">{t("settings.password.new")}</label>
				<SecureInput
					autoComplete="new-password"
					id="settings-new-password"
					onChange={onChange(setNewPassword)}
					value={newPassword}
				/>
			</div>
			<div className="change-password-form__field">
				<label htmlFor="settings-confirm-password">{t("settings.password.confirm")}</label>
				<SecureInput
					autoComplete="new-password"
					id="settings-confirm-password"
					onChange={onChange(setConfirmation)}
					value={confirmation}
				/>
			</div>
			{errorCode && (
				<p className="change-password-form__error" role="alert">{errorMessage}</p>
			)}
			{isDone && (
				<p role="status">{t("settings.password.success")}</p>
			)}
			<FormActions>
				<Button
					disabled={!canSubmit}
					isPending={isPending}
					label={t("settings.password.submit")}
					onClick={onSubmit}
				/>
			</FormActions>
		</section>
	);
};
