import { createContext, Dispatch, SetStateAction, useContext } from "react";

import { getContextError } from "@/contexts/utils";

import { PreparationLiveState, PreparationOverview, SavedPreparation } from "../../types";

export type PreparationsContextValue = {
    /** Registers a newly created preparation; `liveState`: edits made during its first save, carried over (B25) */
    readonly addPreparation: (prep: SavedPreparation, liveState?: PreparationLiveState) => void;
    /** The preparations list of the current workspace was loaded at least once */
    readonly hasFetchedOverview: boolean;
    /** The last load of the preparations list failed: `setShouldFetch(true)` retries it */
    readonly hasOverviewError: boolean;
    readonly isLoading: boolean;
    /** Replaces the saved snapshot after a save, without resetting the live editing state (B20) */
    readonly patchPreparation: (id: string, prep: SavedPreparation) => void;
	readonly preparationsOverview: Record<string, PreparationOverview>;
	readonly preparationsRecord: Record<string, SavedPreparation>;
    readonly selectedPreparation: SavedPreparation | undefined;
    /**
     * Changes when the selected preparation is selected or (re)loaded, not when a save replaces its snapshot: the
     * live editing state (folders, actions, vocabulary, title) is reset from the snapshot only when it changes.
     */
    readonly selectedPreparationLoadKey: string | undefined;
    /**
     * Live state to start from instead of the snapshot when the selected preparation is loaded (B25: edits made during
     * its first save). Undefined otherwise; reset when the preparation is (re)loaded from the server.
     */
    readonly selectedPreparationLiveState: PreparationLiveState | undefined;
    readonly setSelectedPreparation: Dispatch<SetStateAction<string | undefined>>;
    readonly setShouldFetch: Dispatch<SetStateAction<boolean>>;
};
export const PreparationsContext = createContext<PreparationsContextValue | null>(null);

export const usePreparations = () => {
    const ctx = useContext(PreparationsContext);

    if (!ctx) {
        throw new Error(getContextError("usePreparations", "PreparationsProvider"));
    }

    return (ctx);
};
