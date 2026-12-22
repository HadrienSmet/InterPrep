import { PropsWithChildren, useEffect, useMemo, useState } from "react";

import { FolderStructure, PdfMetadata } from "@repo/types";

import { useAuth } from "@/modules/auth";
import { usePreparations } from "@/modules/preparations";

import { FileData } from "../../types";
import { createFileContentCache, fetchFileContent } from "../../utils/fileContent";

import { findFile } from "./foldersManager.utils";
import {
    assignLanguageToFiles as assignLanguageInTree,
    createFolder as createFolderInTree,
    deleteFolder as deleteFolderInTree,
    moveFileToDirectory,
    moveFolder,
    removeFile,
    renameFile as renameFileInTree,
    renameFolder as renameFolderInTree,
    replaceFile,
} from "./foldersTree";
import { FoldersManagerContext, FoldersManagerContextValue, LANGUAGES_STATE, LanguagesState } from "./FoldersManagerContext";

type FoldersManagerProviderProps =
    & { readonly editable: boolean; }
    & PropsWithChildren;
export const FoldersManagerProvider = ({ children, editable }: FoldersManagerProviderProps) => {
    const [foldersStructure, setFoldersStructure] = useState<Array<FolderStructure>>([]);
    const [isEditable, setIsEditable] = useState(editable);
	const [languagesState, setLanguagesState] = useState<LanguagesState>(LANGUAGES_STATE.NULL);
    const [selectedFilePath, setSelectedFilePath] = useState<string | undefined>(undefined);

	const { selectedPreparation, selectedPreparationLiveState, selectedPreparationLoadKey } = usePreparations();
    const { userKey } = useAuth();

    // Contents of the saved files opened in this preparation (A15). Dropped with the provider or when the key changes
    const fileContentCache = useMemo(() => createFileContentCache(file => fetchFileContent(file, userKey)), [userKey]);

    // ---------- Files methods ----------
    // Tree operations are pure (./foldersTree): safe when React calls a state updater twice.
    const changeFileDirectory = (fileId: string, targetFullPath: string) => (
        setFoldersStructure(state => moveFileToDirectory(state, fileId, targetFullPath))
    );
    const deleteFile = (target: PdfMetadata) => setFoldersStructure(state => removeFile(state, target));
    const renameFile = (target: PdfMetadata, newName: string) => setFoldersStructure(state => renameFileInTree(state, target, newName));
    const updateFile = (file: PdfMetadata) => setFoldersStructure(state => replaceFile(state, file));

    // ---------- Folders methods ----------
	const assignLanguageToFiles = (paths: Array<string>, language: string) => (
		setFoldersStructure(state => assignLanguageInTree(state, paths, language))
	);
    const changeFolderDirectory = (sourcePath: string, destinatationPath: string) => (
        setFoldersStructure(state => moveFolder(state, sourcePath, destinatationPath))
    );
    const createFolder = (folderName: string, targetPath: string) => (
        setFoldersStructure(state => createFolderInTree(state, folderName, targetPath))
    );
    const deleteFolder = (targetPath: string) => setFoldersStructure(state => deleteFolderInTree(state, targetPath));
    const renameFolder = (targetPath: string, newName: string) => (
        setFoldersStructure(state => renameFolderInTree(state, targetPath, newName))
    );

    const onDrop = (folder: FolderStructure) => {
		setLanguagesState(LANGUAGES_STATE.OPTIONAL);
		setFoldersStructure(state => [...state, folder]);
	};

    // Reset only when a preparation is (re)loaded, not when a save replaces its snapshot (B20, see PreparationProvider).
    // Edits made during the first save of a new preparation are carried over (B25)
    useEffect(() => {
        if (selectedPreparation) {
            setFoldersStructure((selectedPreparationLiveState ?? selectedPreparation).folders);
        }
    }, [selectedPreparationLoadKey]);

    const selectedFile: FileData = useMemo(() => {
        if (!selectedFilePath) {
            return ({ fileInStructure: null, path: "" });
        }

        return (findFile(foldersStructure, selectedFilePath));
    }, [foldersStructure, selectedFilePath]);

    const value: FoldersManagerContextValue = {
		isEditable,
        files: {
			changeDirectory: changeFileDirectory,
            delete: deleteFile,
            rename: renameFile,
            update: updateFile,
        },
        folders: {
			assignLanguageToFiles,
            changeDirectory: changeFolderDirectory,
            create: createFolder,
            delete: deleteFolder,
            onDrop,
            rename: renameFolder,
        },
        foldersStructure,
		languagesState,
        loadFileContent: fileContentCache.get,
        selectedFile,
		setLanguagesState,
        setIsEditable,
        setSelectedFilePath,
        setFoldersStructure,
    };

    return (
        <FoldersManagerContext.Provider value={value}>
            {children}
        </FoldersManagerContext.Provider>
    );
};
