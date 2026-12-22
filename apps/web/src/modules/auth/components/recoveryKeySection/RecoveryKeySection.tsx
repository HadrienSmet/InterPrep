import { ChangeEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, FormActions, SecureInput } from "@/components";
import { formatDate } from "@/utils";

import { useAuth } from "../../context";

import "./recoveryKeySection.scss";

const WRONG_CREDENTIALS_ERROR_CODE = "wrong_credentials";

/** Settings section: when the recovery key was created, and its replacement (the new key is shown by RecoveryKeyModal). */
export const RecoveryKeySection = () => {
	const [currentPassword, setCurrentPassword] = useState("");
	const [errorCode, setErrorCode] = useState<string | null>(null);
	const [isPending, setIsPending] = useState(false);

	const { recoveryKeyCreatedAt, replaceRecoveryKey } = useAuth();
	const { t } = useTranslation();

	const onChange = (e: ChangeEvent<HTMLInputElement>) => setCurrentPassword(e.target.value);
	const onSubmit = async () => {
		setErrorCode(null);
		setIsPending(true);
		const outcome = await replaceRecoveryKey(currentPassword);
		setIsPending(false);
		if (!outcome.success) {
			setErrorCode(outcome.message);
			return;
		}

		setCurrentPassword("");
	};

	const errorMessage = errorCode === WRONG_CREDENTIALS_ERROR_CODE
		? t("settings.wrongCurrentPassword")
		: t(`auth.errors.${errorCode}`, { defaultValue: t("auth.errors.unknown") });

	return (
		<section className="recovery-key-section">
			<h3>{t("settings.recoveryKey.title")}</h3>
			<p>
				{recoveryKeyCreatedAt
					? t("settings.recoveryKey.createdAt", { date: formatDate(new Date(recoveryKeyCreatedAt), true) })
					: t("settings.recoveryKey.none")
				}
			</p>
			<p className="recovery-key-section__warning">{t("auth.dataLossWarning")}</p>
			<p>{t("settings.recoveryKey.explanations")}</p>
			<div className="recovery-key-section__field">
				<label htmlFor="settings-recovery-current-password">{t("settings.recoveryKey.current")}</label>
				<SecureInput
					autoComplete="current-password"
					id="settings-recovery-current-password"
					onChange={onChange}
					value={currentPassword}
				/>
			</div>
			{errorCode && (
				<p className="recovery-key-section__error" role="alert">{errorMessage}</p>
			)}
			<FormActions>
				<Button
					disabled={currentPassword === ""}
					isPending={isPending}
					label={t("settings.recoveryKey.submit")}
					onClick={onSubmit}
				/>
			</FormActions>
		</section>
	);
};
