import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PiKey } from "react-icons/pi";

import { Button, Checkbox, FormActions, Modal } from "@/components";

import { PendingRecoveryKey, useAuth } from "../../context";

import "./recoveryKeyModal.scss";

export const RECOVERY_KEY_FILE_NAME = "interprep-recovery-key.txt";

/** Why a new key is shown, when it is not obvious (a new account needs no notice). */
const NOTICE_KEYS: Record<PendingRecoveryKey["reason"], string | null> = {
	recovery: "auth.recoveryKey.recoveryNotice",
	replacement: "auth.recoveryKey.replacementNotice",
	signup: null,
	upgrade: "auth.recoveryKey.upgradeNotice",
};

/**
 * Shows a new recovery key once: created at signup, at the upgrade of a legacy account, on request in the settings or
 * by a recovery (which replaces the used key). It cannot be closed before the user confirms they saved it: without
 * it, a forgotten password loses every document.
 */
export const RecoveryKeyModal = () => {
	const [isCopied, setIsCopied] = useState(false);
	const [isSaved, setIsSaved] = useState(false);

	const { acknowledgeRecoveryKey, pendingRecoveryKey } = useAuth();
	const { t } = useTranslation();

	const recoveryKey = pendingRecoveryKey?.formatted ?? "";
	const noticeKey = pendingRecoveryKey ? NOTICE_KEYS[pendingRecoveryKey.reason] : null;

	const onCopy = async () => {
		try {
			await navigator.clipboard.writeText(recoveryKey);
			setIsCopied(true);
		} catch {
			// Clipboard refused (permissions): the key stays visible and downloadable
			setIsCopied(false);
		}
	};
	const onDownload = () => {
		const content = `${t("auth.recoveryKey.fileContent")}\n\n${recoveryKey}\n`;
		const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
		const link = document.createElement("a");
		link.href = url;
		link.download = RECOVERY_KEY_FILE_NAME;
		link.click();
		URL.revokeObjectURL(url);
	};
	const onContinue = () => {
		setIsCopied(false);
		setIsSaved(false);
		acknowledgeRecoveryKey();
	};

	return (
		<Modal
			isOpen={pendingRecoveryKey !== null}
			minWidth="680px"
			onClose={() => null}
			persistant
			width="50%"
		>
			<div className="recovery-key-modal">
				<div className="recovery-key-modal__header">
					<PiKey size={20} />
					<h3>{t("auth.recoveryKey.title")}</h3>
				</div>
				{noticeKey && (
					<p>{t(noticeKey)}</p>
				)}
				<p>{t("auth.recoveryKey.explanations")}</p>
				<code
					aria-label={t("auth.recoveryKey.label")}
					className="recovery-key-modal__key"
				>
					{recoveryKey}
				</code>
				<div className="recovery-key-modal__actions">
					<Button
						label={isCopied ? t("auth.recoveryKey.copied") : t("auth.recoveryKey.copy")}
						onClick={onCopy}
						size="s"
						variant="secondary"
					/>
					<Button
						label={t("auth.recoveryKey.download")}
						onClick={onDownload}
						size="s"
						variant="secondary"
					/>
				</div>
				<p className="recovery-key-modal__warning">{t("auth.dataLossWarning")}</p>
				<div className="recovery-key-modal__confirmation">
					<Checkbox
						checked={isSaved}
						id="recovery-key-saved"
						onChange={(e) => setIsSaved(e.target.checked)}
					/>
					<label htmlFor="recovery-key-saved">{t("auth.recoveryKey.confirmation")}</label>
				</div>
				<FormActions>
					<Button
						disabled={!isSaved}
						label={t("auth.recoveryKey.continue")}
						onClick={onContinue}
					/>
				</FormActions>
			</div>
		</Modal>
	);
};
