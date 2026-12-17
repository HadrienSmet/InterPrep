import { FolderStructure } from "@repo/types";

import { isPdfMetadata } from "../contexts";

type DroppedRoot = {
	readonly folder: FolderStructure;
	/** Name of the dropped root folder, to use as the preparation title */
	readonly title?: string;
};
/**
 * When a single folder is dropped in a preparation whose title was never set, the folder stands for the preparation
 * itself: its name becomes the title and its content is added without the root level.
 */
export const unwrapDroppedRootFolder = (folder: FolderStructure, isTitleUnset: boolean): DroppedRoot => {
	const entries = Object.entries(folder);
	if (!isTitleUnset || entries.length !== 1) return ({ folder });

	const [rootName, rootValue] = entries[0];
	if (isPdfMetadata(rootValue) || Object.keys(rootValue).length === 0) return ({ folder });

	return ({ folder: rootValue, title: rootName });
};
