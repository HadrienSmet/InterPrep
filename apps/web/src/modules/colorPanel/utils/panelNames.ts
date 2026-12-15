import { decryptFieldOrPlaceholder, encryptField, getLockedFieldValue, restoreUnreadableField, UNREADABLE_FIELD_KEYS } from "@/utils";

import { ColorPanelInCreation, ColorPanelType } from "../types";

/**
 * S7: colour panel and swatch names are user content, encrypted in the browser (`enc:v1:` envelope) like workspace
 * names. Colour values stay in clear (see docs/security-and-encryption.md). Legacy plaintext names are still read and
 * migrated in the background (encryption migration job).
 */

const sortColorsByName = (panel: ColorPanelType): ColorPanelType => ({
	...panel,
	// The server can't order encrypted names anymore: restore the alphabetical order it used to give
	colors: [...panel.colors].sort((first, second) => first.name.localeCompare(second.name)),
});

/** Decrypts the names of a panel returned by the API (an undecryptable name shows `placeholder`, A11) */
export const decryptColorPanelNames = async (userKey: CryptoKey, panel: ColorPanelType, placeholder: string): Promise<ColorPanelType> => {
	const colors = [];
	for (const color of panel.colors) {
		const name = await decryptFieldOrPlaceholder(userKey, color.name, placeholder, UNREADABLE_FIELD_KEYS.colorSwatchName(color.id));
		colors.push({ ...color, name: name.value });
	}

	return (sortColorsByName({
		...panel,
		colors,
		name: (await decryptFieldOrPlaceholder(userKey, panel.name, placeholder, UNREADABLE_FIELD_KEYS.colorPanelName(panel.id))).value,
	}));
};
/** Names displayable without the key (locked session): envelopes hidden, legacy plaintext shown */
export const getLockedColorPanel = (panel: ColorPanelType): ColorPanelType => ({
	...panel,
	colors: panel.colors.map(color => ({ ...color, name: getLockedFieldValue(color.name) })),
	name: getLockedFieldValue(panel.name),
});

/**
 * Encrypts the panel and swatch names before they are sent (values and ids unchanged).
 * S8: a saved name that could not be decrypted and still shows the placeholder is sent back unchanged.
 */
export const encryptColorPanelNames = async <T extends ColorPanelInCreation | ColorPanelType>(userKey: CryptoKey, panel: T): Promise<T> => {
	const colors = [];
	for (const color of panel.colors) {
		const name = "id" in color ? restoreUnreadableField(UNREADABLE_FIELD_KEYS.colorSwatchName(color.id), color.name) : color.name;
		colors.push({ ...color, name: await encryptField(userKey, name) });
	}
	const panelName = "id" in panel && panel.name !== undefined
		? restoreUnreadableField(UNREADABLE_FIELD_KEYS.colorPanelName(panel.id), panel.name)
		: panel.name;

	return ({
		...panel,
		colors,
		name: panelName === undefined ? panelName : await encryptField(userKey, panelName),
	});
};

/** Swatch names must stay unique in a panel: checked here since the database can't compare encrypted names */
export const isColorNameTaken = (colors: ColorPanelInCreation["colors"], name: string): boolean => {
	const normalizedName = name.trim().toLowerCase();

	return (colors.some(color => color.name.trim().toLowerCase() === normalizedName));
};
