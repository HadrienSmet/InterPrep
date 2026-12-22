import { FolderStructure, PdfMetadata } from "@repo/types";

import { FileData } from "../../types";

/**
 * A file has a string `id` and `name`; in a folder every value is an object. The content (`file`) can't be used to tell
 * them apart: a saved file has none until it is opened.
 */
export const isPdfMetadata = (value: PdfMetadata | FolderStructure): value is PdfMetadata => {
    return (
        typeof value === "object" &&
        value !== null &&
        typeof value.id === "string" &&
        typeof value.name === "string"
    );
};

export type FileVisitor = (key: string, value: PdfMetadata, path: Array<string>) => [string, PdfMetadata] | null;

/**
 * @description Browse a folder structure to perform an action on a file
 * @returns ClientNewFolderStructure
 */
export const browseStructureToActionOnFile = (
    structure: FolderStructure,
    visitor: FileVisitor,
    path: Array<string> = []
): FolderStructure => {
    const result: FolderStructure = {};

    for (const [key, value] of Object.entries(structure)) {
        const currentPath = [...path, key];

        if (isPdfMetadata(value)) {
            const update = visitor(key, value, currentPath);

            if (update) {
                const [newKey, newValue] = update;

                result[newKey] = newValue;
            }
        } else {
            const newSub = browseStructureToActionOnFile(value, visitor, currentPath);

            result[key] = newSub;
        }
    }

    return (result);
};

/**
 * File paths circulate with and without a leading slash ("/Root/a.pdf" in vocabulary occurrences, "Root/a.pdf" in
 * the selected file path / URL). Lookups accept both forms; this returns the form without leading slash(es).
 */
export const stripLeadingSlash = (path: string) => path.replace(/^\/+/, "");

/** Finds a file by path in one structure. Accepts "/Root/a.pdf" as well as "Root/a.pdf". */
export const getPdfMetadata = (structure: FolderStructure, targetPath: string, browsedPath?: string): PdfMetadata | null => {
    const originPath = browsedPath ?? "";
    const normalizedTarget = `/${stripLeadingSlash(targetPath)}`;
    for (const [key, value] of Object.entries(structure)) {
        const currentPath = `${originPath}/${key}`;

        if (isPdfMetadata(value)) {
            if (normalizedTarget === currentPath) return (value);
        } else {
            const result = getPdfMetadata(value, normalizedTarget, currentPath);

            if (result) return (result);
        }
    }

    return (null);
};
export const getTargetKeys = (targetPath: string) => targetPath.split("/").filter(Boolean);

const searchNode = (
    node: FolderStructure,
    prefix: string,
    target: string
): FileData | null => {
    for (const [key, value] of Object.entries(node)) {
        const currentPath = prefix ? `${prefix}/${key}` : key;

        if (isPdfMetadata(value)) {
            if (currentPath === target) {
                return ({ fileInStructure: value, path: currentPath });
            }
            continue;
        }

        const sub = searchNode(value, currentPath, target);
        if (sub) return (sub);
    }

    return (null);
};

/** Finds a file in every root. Accepts "/Root/a.pdf" as well as "Root/a.pdf"; the returned path has no leading slash. */
export const findFile = (nodes: Array<FolderStructure>, target: string): FileData => {
    const normalizedTarget = stripLeadingSlash(target);
    for (const root of nodes) {
        const result = searchNode(root, "", normalizedTarget);
        if (result) return (result);
    }

    return ({ fileInStructure: null, path: "" });
};
