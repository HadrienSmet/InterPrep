import {
	CIPHER_CONTEXTS,
	CipherContext,
	decryptFieldOrPlaceholder,
	encryptField,
	getLockedFieldValue,
	isUnreadableField,
	restoreUnreadableField,
	UNREADABLE_FIELD_KEYS,
} from "@/utils";

import { ColorPanelInCreation, ColorPanelType, ColorSwatch } from "../types";

/**
 * S7: colour panel and swatch names are user content, encrypted in the browser like workspace names. Colour values
 * stay in clear (see docs/security-and-encryption.md). Each name is an `enc:v2:` envelope bound to its panel / swatch
 * id (`CIPHER_CONTEXTS`): a name moved to another panel or swatch is unreadable.
 */

/** Panel as sent to the API: the panel and every swatch carry their client id (plan ciphertext-binding §4.3) */
export type ColorPanelWithIds<T extends ColorPanelInCreation | ColorPanelType> =
	& Omit<T, "colors" | "id">
	& { readonly colors: Array<ColorSwatch>; readonly id: string; };

const sortColorsByName = (panel: ColorPanelType): ColorPanelType => ({
	...panel,
	// The server can't order encrypted names anymore: restore the alphabetical order it used to give
	colors: [...panel.colors].sort((first, second) => first.name.localeCompare(second.name)),
});

/** Decrypts the names of a panel returned by the API (an undecryptable name shows `placeholder`, A11) */
export const decryptColorPanelNames = async (userKey: CryptoKey, panel: ColorPanelType, placeholder: string): Promise<ColorPanelType> => {
	const colors = [];
	for (const color of panel.colors) {
		// Lazy contexts: a non-UUID id returned by the API gives the placeholder instead of failing the panel
		const name = await decryptFieldOrPlaceholder(
			userKey,
			color.name,
			placeholder,
			UNREADABLE_FIELD_KEYS.colorSwatchName(color.id),
			() => CIPHER_CONTEXTS.colorSwatchName(color.id),
		);
		colors.push({ ...color, name: name.value });
	}

	return (sortColorsByName({
		...panel,
		colors,
		name: (await decryptFieldOrPlaceholder(
			userKey,
			panel.name,
			placeholder,
			UNREADABLE_FIELD_KEYS.colorPanelName(panel.id),
			() => CIPHER_CONTEXTS.colorPanelName(panel.id),
		)).value,
	}));
};
/** Names displayable without the key (locked session): envelopes hidden, legacy plaintext shown */
export const getLockedColorPanel = (panel: ColorPanelType): ColorPanelType => ({
	...panel,
	colors: panel.colors.map(color => ({ ...color, name: getLockedFieldValue(color.name) })),
	name: getLockedFieldValue(panel.name),
});

/**
 * S8: a saved name that could not be decrypted and still shows the placeholder is sent back as received, never
 * re-encrypted (a value injected by the server would otherwise become a genuine envelope)
 */
const encryptOrRestoreName = async (userKey: CryptoKey, fieldKey: string, name: string, getContext: () => CipherContext): Promise<string> => (
	isUnreadableField(fieldKey, name)
		? restoreUnreadableField(fieldKey, name)
		: encryptField(userKey, name, getContext())
);

/**
 * Encrypts the panel and swatch names before they are sent (values unchanged). A new panel or swatch (without id)
 * gets its client id (`crypto.randomUUID()`) here, before encryption, since its name is bound to it.
 */
export const encryptColorPanelNames = async <T extends ColorPanelInCreation | ColorPanelType>(
	userKey: CryptoKey,
	panel: T,
): Promise<ColorPanelWithIds<T>> => {
	const colors: Array<ColorSwatch> = [];
	for (const color of panel.colors) {
		const id = "id" in color && color.id ? color.id : crypto.randomUUID();
		const name = await encryptOrRestoreName(userKey, UNREADABLE_FIELD_KEYS.colorSwatchName(id), color.name, () => CIPHER_CONTEXTS.colorSwatchName(id));
		colors.push({ ...color, id, name });
	}
	const id = "id" in panel && panel.id ? panel.id : crypto.randomUUID();
	const name = panel.name === undefined
		? panel.name
		: await encryptOrRestoreName(userKey, UNREADABLE_FIELD_KEYS.colorPanelName(id), panel.name, () => CIPHER_CONTEXTS.colorPanelName(id));

	// TypeScript can't narrow a spread generic to `Omit<T, ...>`
	return ({ ...panel, colors, id, name } as ColorPanelWithIds<T>);
};

/** Swatch names must stay unique in a panel: checked here since the database can't compare encrypted names */
export const isColorNameTaken = (colors: ColorPanelInCreation["colors"], name: string): boolean => {
	const normalizedName = name.trim().toLowerCase();

	return (colors.some(color => color.name.trim().toLowerCase() === normalizedName));
};
