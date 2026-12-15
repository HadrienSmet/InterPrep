export const LOCAL_STORAGE = {
	coloPanel: "colorPanelId",
	cryptoSalt: "cryptoSalt",
	/** Legacy: tokens used to be stored here. Only read to delete them (see `clearLegacyAuthTokens`). */
	legacyRefresh: "authRefresh",
	legacyToken: "authToken",
	/** Server rows created by preparation saves that never completed, deleted if the save is abandoned (B22) */
	pendingSaves: "pendingPreparationSaves",
	theme: "theme",
	userId: "userId",
	workspace: "workspaceId",
};
