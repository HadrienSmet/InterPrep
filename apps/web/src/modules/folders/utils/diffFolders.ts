import {
	FilesActionsStore,
	FolderStructure,
	PdfFile,
	PdfMetadata,
} from "@repo/types";

import { FILES } from "@/modules/files";

import { isPdfMetadata } from "../contexts";

export type NewFile = {
	readonly filePath: string;
	readonly pdfFile: PdfFile;
};
type FileToPatchInDelta =
	& FILES.FileToPatch
	& {
		actions?: string;
		language?: string;
	};

export type Delta = {
	readonly filesToPatch: Array<FileToPatchInDelta>;
	readonly newFiles: Array<NewFile>;
	/** Ids of the saved files that are not in the structure anymore (deleted by the user) */
	readonly removedFileIds: Array<string>;
};
type DiffFoldersItem = {
	readonly actions: FilesActionsStore;
	readonly folders: Array<FolderStructure>;
};

/** Clé "identité" du fichier. On privilégie la référence File, sinon fallback (name|size|lastModified). */
const makeFileKey = (pdf: PdfMetadata): string => {
	const file = (pdf.file ?? {}) as any;

	// Cas idéal : référence stable injectée sur l'objet File
	const refId = file.__refId ?? undefined;
	if (refId) return (`ref:${refId}`);

	// Encore mieux si ton PdfMetadata/PdfFile a déjà un id stable
	if (pdf.id) return (`pdf:${pdf.id}`);

	// Fallback stable au renommage
	const size = file.size ?? "unk";
	const lastModified = file.lastModified ?? "unk";
	return (`sig:${size}|${lastModified}`);
};

type Indexed = {
	byKey: Map<string, { path: string; pdf: PdfFile }>;
	pathByKey: Map<string, string>;
};
/** Aplati un FolderStructure[] en map: fileKey -> infos (chemin, pdf, métadonnées d'actions) */
const indexStructures = (item: DiffFoldersItem) => {
	const output: Indexed = {
		byKey: new Map(),
		pathByKey: new Map(),
	};

	const walk = (node: FolderStructure, base: string) => {
		for (const [name, value] of Object.entries(node)) {
			const currentPath = base ? `${base}/${name}` : `/${name}`;

			if (isPdfMetadata(value)) {
				const key = makeFileKey(value);
				const fileActions = item.actions[value.id] ?? {};

				output.byKey.set(key, {
					path: currentPath,
					pdf: { ...value, actions: fileActions },
				});
				output.pathByKey.set(key, currentPath);
			} else {
				walk(value, currentPath);
			}
		}
	};

	for (const root of item.folders) walk(root, "");
	return (output);
};
const shouldPatchLanguage = (oldPdf: PdfFile, newPdf: PdfFile): boolean => {
	const oldLanguage = oldPdf.language;
	const newLanguage = newPdf.language;

	// On ne patch que l’attribution initiale d’une langue
	return (
		(oldLanguage === undefined || oldLanguage === null) &&
		typeof newLanguage === "string" &&
		newLanguage.trim().length > 0
	);
};

const getParentPath = (fullPath: string): string => {
	const parts = fullPath.split("/");
	parts.pop();

	return (parts.join("/") || "/");
};

/** JSON with sorted object keys, so two equal values serialise identically whatever their key order. */
const stableStringify = (value: unknown): string => JSON.stringify(value, (_key, nested: unknown) => {
	if (nested && typeof nested === "object" && !Array.isArray(nested)) {
		return (Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b))));
	}

	return (nested);
});
/**
 * Any difference in a file's actions (added, removed or edited drawing / reference / note, new or removed page)
 * requires sending them: the server replaces the whole actions blob of the file (chunk upload), so deletions
 * are persisted as well.
 */
export const haveFileActionsChanged = (before: PdfFile["actions"], after: PdfFile["actions"]): boolean => (
	stableStringify(before ?? {}) !== stableStringify(after ?? {})
);

type DiffFoldersParams = {
	readonly before: DiffFoldersItem;
	readonly after: DiffFoldersItem;
};
/** Calcule le delta */
export const diffFolderStructures = ({
	before,
	after,
}: DiffFoldersParams): Delta => {
	const oldIdx = indexStructures(before);
	const newIdx = indexStructures(after);

	const newFiles: Delta["newFiles"] = [];
	const filesToPatch: Delta["filesToPatch"] = [];

	for (const [key, { path: newPath, pdf: newPdf }] of newIdx.byKey.entries()) {
		let hasToPatchFile = false;
		const fileToPatch: FileToPatchInDelta = { id: newPdf.id };
		const oldPath = oldIdx.pathByKey.get(key);
		const oldEntry = oldIdx.byKey.get(key);

		const newParentPath = getParentPath(newPath);
		const oldParentPath = oldPath ? getParentPath(oldPath) : undefined;

		if (!oldPath || !oldEntry) {
			newFiles.push({ filePath: newParentPath, pdfFile: newPdf });
			continue;
		}

		// Déplacement du fichier
		if (oldParentPath !== newParentPath) {
			hasToPatchFile = true;
			fileToPatch.filePath = newParentPath;
		}

		// Renommage du fichier
		// Le plus fiable ici est de comparer le nom métier
		if (oldEntry.pdf.name !== newPdf.name) {
			hasToPatchFile = true;
			fileToPatch.name = newPdf.name;
		}

		// Nouveau : on patch si la langue vient d’être définie
		if (shouldPatchLanguage(oldEntry.pdf, newPdf)) {
			hasToPatchFile = true;
			fileToPatch.language = newPdf.language;
		}

		if (haveFileActionsChanged(oldEntry.pdf.actions, newPdf.actions)) {
			hasToPatchFile = true;
			fileToPatch.actions = JSON.stringify(newPdf.actions);
		}

		if (hasToPatchFile) {
			filesToPatch.push(fileToPatch);
		}
	}

	// Compared by id (not by key): deleting a file server-side is destructive, so only a saved file whose id is
	// absent from the current structure counts as removed
	const currentFileIds = new Set([...newIdx.byKey.values()].map(({ pdf }) => pdf.id));
	const removedFileIds = [...new Set([...oldIdx.byKey.values()].map(({ pdf }) => pdf.id))]
		.filter((id) => Boolean(id) && !currentFileIds.has(id));

	return ({ newFiles, filesToPatch, removedFileIds });
};
