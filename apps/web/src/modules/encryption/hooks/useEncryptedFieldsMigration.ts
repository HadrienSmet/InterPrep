import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/modules/auth";

import { MigrationProgress } from "../types";
import { apiMigrationSource, runEncryptedFieldsMigrationExclusively } from "../utils";

/** Lets the first screens load before the migration starts reading the user's data */
export const MIGRATION_START_DELAY_MS = 3_000;

/**
 * Starts the migration of legacy plaintext fields (A11) in the background once the key is available (sign-in or
 * unlock). Runs once per key, never blocks the UI and never throws: failures are logged and retried at the next
 * unlock. Returns the progress while something is being migrated, null otherwise.
 */
export const useEncryptedFieldsMigration = (): MigrationProgress | null => {
	const [progress, setProgress] = useState<MigrationProgress | null>(null);

	/** Key the migration already ran (or is running) with: guards StrictMode double effects and re-renders */
	const migratedKeyRef = useRef<CryptoKey | null>(null);

	const { userKey } = useAuth();

	useEffect(() => {
		if (!userKey || migratedKeyRef.current === userKey) return;

		const timeout = setTimeout(() => {
			migratedKeyRef.current = userKey;
			runEncryptedFieldsMigrationExclusively({
				onProgress: (next) => setProgress(next.done < next.total ? next : null),
				source: apiMigrationSource,
				userKey,
			})
				.catch((error) => console.error("The encryption migration stopped.\nError: ", error))
				.finally(() => setProgress(null));
		}, MIGRATION_START_DELAY_MS);

		return (() => clearTimeout(timeout));
	}, [userKey]);

	return (progress);
};
