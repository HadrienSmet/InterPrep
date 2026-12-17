import { PropsWithChildren, useEffect, useState } from "react";

import { FilesActionsStore } from "@repo/types";

import { FIRST_PAGE } from "@/modules/files/utils";
import { usePreparations } from "@/modules/preparations";

import { FoldersActionsContext, FoldersActionsContextValue } from "./FoldersActionsContext";

const EMPTY_PAGE_ACTIONS = { elements: [], references: [], generatedResources: [] } as const;
const EMPTY_FILE_ACTIONS = { [FIRST_PAGE]: EMPTY_PAGE_ACTIONS } as const;

export const FoldersActionsProvider = ({ children }: PropsWithChildren) => {
    const [foldersActions, setFoldersActions] = useState<FilesActionsStore>({});

	const { selectedPreparation, selectedPreparationLiveState, selectedPreparationLoadKey } = usePreparations();

    const getFileActions: FoldersActionsContextValue["getFileActions"] = (fileId) => (foldersActions[fileId] ?? EMPTY_FILE_ACTIONS);
    const getPageActions: FoldersActionsContextValue["getPageActions"] = (fileId, pageIndex) => (foldersActions[fileId]?.[pageIndex] ?? EMPTY_PAGE_ACTIONS);
    const updatePageActions: FoldersActionsContextValue["updatePageActions"] = (fileId, pageIndex, newAction) => (
        setFoldersActions(state => ({
            ...state,
            [fileId]: {
                ...state[fileId],
                [pageIndex]: newAction,
            },
        }))
    );

    // Reset only when a preparation is (re)loaded, not when a save replaces its snapshot: the live state is then
    // rebased by PreparationProvider so edits made during the save are kept (B20); edits made during the first save of
    // a new preparation are carried over (B25)
    useEffect(() => {
        if (selectedPreparation) {
            setFoldersActions((selectedPreparationLiveState ?? selectedPreparation).foldersActions);
        }
    }, [selectedPreparationLoadKey]);

    const value = {
        foldersActions,
        getFileActions,
        getPageActions,
        setFoldersActions,
        updatePageActions,
    };

    return (
        <FoldersActionsContext.Provider value={value}>
            {children}
        </FoldersActionsContext.Provider>
    );
};
