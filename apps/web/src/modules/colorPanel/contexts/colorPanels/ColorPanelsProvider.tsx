import { PropsWithChildren, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/contexts";

import { useAuth } from "@/modules/auth";

import { getAll } from "../../service";
import { ColorPanelType } from "../../types";
import { decryptColorPanelNames, getLockedColorPanel } from "../../utils";

import { useColorPanel } from "../colorPanel";

import { ColorPanelsContext } from "./ColorPanelsContext";

const sortByName = (panels: Array<ColorPanelType>) => (
	[...panels].sort((first, second) => first.name.localeCompare(second.name))
);

/**
 * Every color panel of the user. Names are encrypted (S7): the panels are kept as the API returns them and exposed
 * decrypted once the key is available (envelopes hidden while the session is locked). The list is fetched again when
 * the panel managed by `ColorPanelProvider` is created, updated or deleted.
 */
export const ColorPanelsProvider = ({ children }: PropsWithChildren) => {
	const [storedPanels, setStoredPanels] = useState<Array<ColorPanelType>>([]);
	const [decryptedPanels, setDecryptedPanels] = useState<Array<ColorPanelType> | null>(null);
	const [hasFetched, setHasFetched] = useState(false);
	const [isLoading, setIsLoading] = useState(false);

	const { userKey } = useAuth();
	const { colorPanel, isLoading: isPanelLoading } = useColorPanel();
	const { t } = useTranslation();
	const { showToast } = useToast();

	// The managed panel changed (created, updated, deleted): its new state comes from the server
	useEffect(() => {
		if (isPanelLoading) return;

		let isCancelled = false;
		const fetchColorPanels = async () => {
			setIsLoading(true);
			try {
				const response = await getAll();

				if (isCancelled) return;
				if (response.success) {
					setStoredPanels(response.data);
				} else {
					console.error(`An error occured while retrieving color panels - ${response.message}`);
					showToast({ message: t("colorPanel.errors.load") });
				}
			} catch (error) {
				if (isCancelled) return;
				// Network error or server unreachable
				console.error("An error occured while retrieving color panels.\nError: ", error);
				showToast({ message: t("colorPanel.errors.load") });
			} finally {
				// A cancelled request leaves the state to the one that replaced it
				if (!isCancelled) {
					setIsLoading(false);
					setHasFetched(true);
				}
			}
		};

		fetchColorPanels();

		return (() => {
			isCancelled = true;
		});
	}, [isPanelLoading, colorPanel?.id]);
	useEffect(() => {
		if (!userKey) {
			setDecryptedPanels(null);
			return;
		}

		let isCancelled = false;
		const decryptPanels = async () => {
			const panels = [];
			for (const panel of storedPanels) {
				panels.push(await decryptColorPanelNames(userKey, panel, t("commons.unreadableItem")));
			}

			if (!isCancelled) setDecryptedPanels(sortByName(panels));
		};

		decryptPanels();

		return (() => {
			isCancelled = true;
		});
	}, [storedPanels, userKey]);

	const colorPanels = useMemo(() => (
		decryptedPanels ?? storedPanels.map(getLockedColorPanel)
	), [decryptedPanels, storedPanels]);

	const value = {
		colorPanels,
		hasFetched,
		isLoading,
	};

	return (
		<ColorPanelsContext.Provider value={value}>
			{children}
		</ColorPanelsContext.Provider>
	);
};
