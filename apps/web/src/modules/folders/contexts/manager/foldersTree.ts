import { FolderStructure, PdfMetadata } from "@repo/types";

import { browseStructureToActionOnFile, FileVisitor, getTargetKeys, isPdfMetadata } from "./foldersManager.utils";

/**
 * Pure operations on the folders structures used by FoldersManagerProvider (`setFoldersStructure(state => op(state, ...))`).
 * They never mutate their input: React may call state updaters twice (StrictMode), and the saved snapshot of a
 * preparation shares objects with the live state.
 */

// ---------- Files ----------

/**
 * Inserts `entry` under `key` in the folder at `parts` (missing folders are created) without mutating `structure`.
 * Returns null when a segment of the path is a file.
 */
const insertEntry = (
    structure: FolderStructure,
    parts: Array<string>,
    key: string,
    entry: FolderStructure | PdfMetadata,
): FolderStructure | null => {
    const [head, ...rest] = parts;

    if (!head) {
        return ({ ...structure, [key]: entry });
    }

    const current = structure[head];
    if (current !== undefined && isPdfMetadata(current)) return (null);

    const updatedChild = insertEntry(current ?? {}, rest, key, entry);
    if (!updatedChild) return (null);

    return ({ ...structure, [head]: updatedChild });
};
/**
 * Index of the root structure the path "/Root/..." belongs to (a root is the structure holding the `Root` folder),
 * or `fallbackIndex` when no root has it (e.g. loose files structure).
 */
const findRootIndex = (structures: Array<FolderStructure>, parts: Array<string>, fallbackIndex: number) => {
    const [rootName] = parts;
    if (!rootName) return (fallbackIndex);

    const rootIndex = structures.findIndex(structure => (
        rootName in structure && !isPdfMetadata(structure[rootName])
    ));

    return (rootIndex < 0 ? fallbackIndex : rootIndex);
};

/**
 * Moves the file whose id is `fileId` (ids are unique, names are not) into the folder at `targetFullPath`, creating
 * missing folders, in the root that holds that folder.
 */
export const moveFileToDirectory = (
    structures: Array<FolderStructure>,
    fileId: string,
    targetFullPath: string,
): Array<FolderStructure> => {
    let fileToMove: { readonly key: string; readonly value: PdfMetadata; } | null = null;
    let sourceIndex = -1;

    const extractFile = (structure: FolderStructure): FolderStructure => {
        const result: FolderStructure = {};

        for (const [key, value] of Object.entries(structure)) {
            if (!fileToMove && isPdfMetadata(value) && value.id === fileId) {
                fileToMove = { key, value };
                continue; // Remove it
            }

            result[key] = isPdfMetadata(value) ? value : extractFile(value);
        }

        return (result);
    };

    const extracted = structures.map((structure, index) => {
        if (fileToMove) return (structure);

        const next = extractFile(structure);
        if (fileToMove) sourceIndex = index;

        return (next);
    });

    const moved = fileToMove as { readonly key: string; readonly value: PdfMetadata; } | null;
    if (!moved) return (structures);

    const pathParts = getTargetKeys(targetFullPath);
    const targetIndex = findRootIndex(extracted, pathParts, sourceIndex);
    const inserted = insertEntry(extracted[targetIndex], pathParts, moved.key, moved.value);
    if (!inserted) return (structures);

    return (extracted.map((structure, index) => (index === targetIndex ? inserted : structure)));
};

/** Removes `target` (compared by reference). */
export const removeFile = (structures: Array<FolderStructure>, target: PdfMetadata): Array<FolderStructure> => {
    const visitor: FileVisitor = (key, value) => {
        if (value === target) return (null);

        return ([key, value]);
    };

    return (structures.map(folder => browseStructureToActionOnFile(folder, visitor)));
};

/** Renames `target` (compared by reference): new key, new name and a renamed File when its content is in memory. */
export const renameFile = (structures: Array<FolderStructure>, target: PdfMetadata, newName: string): Array<FolderStructure> => {
    const visitor: FileVisitor = (key, value) => {
        if (value === target) {
            const updatedFile = value.file && new File([value.file], newName, {
                type: value.file.type,
                lastModified: value.file.lastModified,
            });

            return ([newName, { ...value, file: updatedFile, name: newName }]);
        }

        return ([key, value]);
    };

    return (structures.map(folder => browseStructureToActionOnFile(folder, visitor)));
};

/**
 * Replaces the file with the same id as `file` by `file` (with a fresh File keeping the previous type / lastModified
 * when its content is in memory).
 */
export const replaceFile = (structures: Array<FolderStructure>, file: PdfMetadata): Array<FolderStructure> => {
    const visitor: FileVisitor = (key, value) => {
        if (value.id !== file.id) {
            return ([key, value]);
        }

        const updatedFile = file.file && new File(
            [file.file],
            file.name,
            {
                type: value.file?.type ?? file.file.type,
                lastModified: value.file?.lastModified ?? file.file.lastModified,
            }
        );

        return ([
            key,
            {
                ...file,
                file: updatedFile
            },
        ]);
    };

    return (structures.map(folder => browseStructureToActionOnFile(folder, visitor)));
};

/** Sets `language` on the files whose path ("/Root/a.pdf") is in `paths`. */
export const assignLanguageToFiles = (
    structures: Array<FolderStructure>,
    paths: Array<string>,
    language: string,
): Array<FolderStructure> => {
    const targetPaths = new Set(paths);

    const updateStructure = (structure: FolderStructure, parentPath = ""): FolderStructure => {
        const updated: FolderStructure = {};

        for (const [key, value] of Object.entries(structure)) {
            const currentPath = `${parentPath}/${key}`;

            if (isPdfMetadata(value)) {
                updated[key] = targetPaths.has(currentPath)
                    ? { ...value, language }
                    : value;
                continue;
            }

            updated[key] = updateStructure(value, currentPath);
        }

        return (updated);
    };

    return (structures.map((folder) => updateStructure(folder)));
};

// ---------- Folders ----------

/**
 * Moves the folder at `sourcePath` into the folder at `destinationPath` (an entry with the same name there is
 * replaced). The destination may be in another root: the folder is inserted in the root holding the destination (B23).
 */
export const moveFolder = (
    structures: Array<FolderStructure>,
    sourcePath: string,
    destinationPath: string,
): Array<FolderStructure> => {
    const sourceParts = getTargetKeys(sourcePath);
    const destinationParts = getTargetKeys(destinationPath);
    const folderName = sourceParts[sourceParts.length - 1];

    if (!folderName) return (structures);

    /** Removes the folder at the exact path `parts`, copying only the folders along that path */
    const extractFolder = (structure: FolderStructure, parts: Array<string>): [FolderStructure, FolderStructure | null] => {
        const [head, ...rest] = parts;
        const value = structure[head];

        if (value === undefined || isPdfMetadata(value)) return ([structure, null]);

        if (rest.length === 0) {
            const result: FolderStructure = {};
            for (const [key, child] of Object.entries(structure)) {
                if (key !== head) result[key] = child;
            }

            return ([result, value]);
        }

        const [updatedChild, moved] = extractFolder(value, rest);
        if (!moved) return ([structure, null]);

        return ([{ ...structure, [head]: updatedChild }, moved]);
    };

    let folderToMove: FolderStructure | null = null;
    let sourceIndex = -1;
    const extracted = structures.map((structure, index) => {
        if (folderToMove) return (structure);

        const [next, moved] = extractFolder(structure, sourceParts);
        if (moved) {
            folderToMove = moved;
            sourceIndex = index;
        }

        return (next);
    });

    const moved = folderToMove as FolderStructure | null;
    if (!moved) return (structures);

    const targetIndex = findRootIndex(extracted, destinationParts, sourceIndex);
    const inserted = insertEntry(extracted[targetIndex], destinationParts, folderName, moved);
    if (!inserted) return (structures);

    return (extracted.map((structure, index) => (index === targetIndex ? inserted : structure)));
};

/** Creates an empty folder `folderName` inside the folder at `targetPath` (an existing entry with that name is replaced). */
export const createFolder = (structures: Array<FolderStructure>, folderName: string, targetPath: string): Array<FolderStructure> => {
    const pathParts = getTargetKeys(targetPath);

    const create = (structure: FolderStructure, parts: Array<string>): FolderStructure => {
        if (parts.length === 0) return (structure);

        const [current, ...rest] = parts;
        const result: FolderStructure = {};

        for (const [key, value] of Object.entries(structure)) {
            if (key !== current) {
                result[key] = value;
                continue;
            }

            if (isPdfMetadata(value)) {
                result[key] = value;
                continue;
            }

            result[key] = rest.length === 0
                ? { ...value, [folderName]: {} }
                : create(value, rest);
        }

        return (result);
    };

    return (structures.map(structure => create(structure, pathParts)));
};

/** Removes the entry at `targetPath` (folder, or file when the path points to one). */
export const deleteFolder = (structures: Array<FolderStructure>, targetPath: string): Array<FolderStructure> => {
    const pathParts = getTargetKeys(targetPath);

    const removeEntry = (structure: FolderStructure, parts: Array<string>): FolderStructure => {
        if (parts.length === 0) return (structure);

        const [current, ...rest] = parts;
        const result: FolderStructure = {};

        for (const [key, value] of Object.entries(structure)) {
            if (key !== current) {
                result[key] = value;
                continue;
            }

            if (rest.length === 0) {
                // Skip it = delete
                continue;
            }

            if (!isPdfMetadata(value)) {
                result[key] = removeEntry(value, rest);
                continue;
            }

            result[key] = value;
        }

        return (result);
    };

    return (structures.map(structure => removeEntry(structure, pathParts)));
};

/** Renames the entry at `targetPath`, keeping its position among its siblings. */
export const renameFolder = (structures: Array<FolderStructure>, targetPath: string, newName: string): Array<FolderStructure> => {
    const pathParts = getTargetKeys(targetPath);

    const changeName = (structure: FolderStructure, parts: Array<string>): FolderStructure => {
        if (parts.length === 0) return (structure);

        const [current, ...rest] = parts;
        const result: FolderStructure = {};

        for (const [key, value] of Object.entries(structure)) {
            if (key !== current) {
                result[key] = value;
                continue;
            }

            if (rest.length === 0) {
                result[newName] = value;
                continue;
            }

            if (!isPdfMetadata(value)) {
                result[key] = changeName(value, rest);
                continue;
            }

            result[key] = value;
        }

        return (result);
    };

    return (structures.map(structure => changeName(structure, pathParts)));
};
