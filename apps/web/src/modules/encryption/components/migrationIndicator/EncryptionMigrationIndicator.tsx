import { useTranslation } from "react-i18next";

import { useEncryptedFieldsMigration } from "../../hooks";

import "./encryptionMigrationIndicator.scss";

/** Discreet status shown while legacy data is being encrypted in the background; renders nothing otherwise */
export const EncryptionMigrationIndicator = () => {
	const { t } = useTranslation();
	const progress = useEncryptedFieldsMigration();

	if (!progress) {
		return (null);
	}

	return (
		<p className="encryption-migration-indicator" role="status">
			{t("encryption.migration.running", { done: progress.done, total: progress.total })}
		</p>
	);
};
