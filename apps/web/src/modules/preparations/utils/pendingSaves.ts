import { CallOutput, isNotFoundError, LOCAL_STORAGE, safeJsonParse } from "@/utils";

/**
 * Server rows created by a preparation save that did not complete (B22). Saving is not atomic: a failed save keeps
 * what it created so a retry can reuse it, but if the user abandons the save (leaves the editor, closes the tab),
 * those rows are only partial data the user never saw saved, so they are deleted:
 *  - right away when the editor is left (PreparationProvider unmount),
 *  - otherwise on the next load, once the record is older than ABANDONED_SAVE_DELAY_MS (another tab may still be
 *    retrying a recent one).
 * Records live in localStorage so a reload or a closed tab still gets cleaned up.
 */
export type PendingSave = {
    /** Server ids of the files created by the unfinished save */
    readonly fileIds: Array<string>;
    /** The preparation itself was created by the unfinished save (first save of a new preparation) */
    readonly isNewPreparation: boolean;
    readonly preparationId: string;
    /** Last attempt (ms since epoch) */
    readonly updatedAt: number;
    readonly workspaceId: string;
};

export const ABANDONED_SAVE_DELAY_MS = 10 * 60 * 1000;

const isPendingSave = (value: unknown): value is PendingSave => (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PendingSave).preparationId === "string" &&
    typeof (value as PendingSave).workspaceId === "string" &&
    typeof (value as PendingSave).isNewPreparation === "boolean" &&
    typeof (value as PendingSave).updatedAt === "number" &&
    Array.isArray((value as PendingSave).fileIds)
);

export const readPendingSaves = (): Array<PendingSave> => {
    const stored = localStorage.getItem(LOCAL_STORAGE.pendingSaves);
    if (!stored) return ([]);

    try {
        const parsed = safeJsonParse<unknown>(stored);

        return (Array.isArray(parsed) ? parsed.filter(isPendingSave) : []);
    } catch {
        return ([]);
    }
};
const writePendingSaves = (saves: Array<PendingSave>) => {
    if (saves.length === 0) {
        localStorage.removeItem(LOCAL_STORAGE.pendingSaves);
        return;
    }

    localStorage.setItem(LOCAL_STORAGE.pendingSaves, JSON.stringify(saves));
};

export const getPendingSave = (preparationId: string): PendingSave | null => (
    readPendingSaves().find(save => save.preparationId === preparationId) ?? null
);
/** Records (or refreshes) what an unfinished save of `preparationId` created */
export const recordPendingSave = (save: Omit<PendingSave, "updatedAt">, now = Date.now()) => {
    const others = readPendingSaves().filter(item => item.preparationId !== save.preparationId);

    if (!save.isNewPreparation && save.fileIds.length === 0) {
        writePendingSaves(others);
        return;
    }

    writePendingSaves([...others, { ...save, fileIds: [...new Set(save.fileIds)], updatedAt: now }]);
};
/** Marks the record of `preparationId` (if any) as still in use: a running save is never seen as abandoned */
export const touchPendingSave = (preparationId: string, now = Date.now()) => {
    const saves = readPendingSaves();
    if (!saves.some(save => save.preparationId === preparationId)) return;

    writePendingSaves(saves.map(save => (save.preparationId === preparationId ? { ...save, updatedAt: now } : save)));
};
/** The save completed (or its rows were deleted): nothing to clean up anymore */
export const clearPendingSave = (preparationId: string) => {
    writePendingSaves(readPendingSaves().filter(save => save.preparationId !== preparationId));
};

type DeleteOutput = CallOutput<unknown>;
export type PendingSaveServices = {
    readonly deleteFile: (params: { readonly fileId: string; readonly preparationId: string; }) => Promise<DeleteOutput>;
    readonly deletePreparation: (params: { readonly preparationId: string; readonly workspaceId: string; }) => Promise<DeleteOutput>;
};
/** A 404 means already deleted: that counts as done */
const isDeleted = (response: DeleteOutput) => (response.success || isNotFoundError(response.message));

/** Deletes the rows of one abandoned save. Returns what could not be deleted (kept for a later attempt), or null. */
const deleteAbandonedSave = async (save: PendingSave, services: PendingSaveServices): Promise<PendingSave | null> => {
    try {
        if (save.isNewPreparation) {
            const response = await services.deletePreparation({ preparationId: save.preparationId, workspaceId: save.workspaceId });

            return (isDeleted(response) ? null : save);
        }

        const remainingFileIds: Array<string> = [];
        for (const fileId of save.fileIds) {
            const response = await services.deleteFile({ fileId, preparationId: save.preparationId });
            if (!isDeleted(response)) remainingFileIds.push(fileId);
        }

        return (remainingFileIds.length > 0 ? { ...save, fileIds: remainingFileIds } : null);
    } catch (error) {
        console.error(`An abandoned save of preparation ${save.preparationId} could not be cleaned up.\nError: `, error);

        return (save);
    }
};

type CleanupAbandonedSavesParams = {
    /** Records younger than this are left alone (default ABANDONED_SAVE_DELAY_MS) */
    readonly minAgeMs?: number;
    readonly now?: number;
    /** Only clean up this preparation */
    readonly preparationId?: string;
    readonly services: PendingSaveServices;
};
/**
 * Deletes the rows of abandoned saves (best effort: what fails is kept and retried next time).
 * Returns the ids of the preparations that were deleted.
 */
export const cleanupAbandonedSaves = async ({
    minAgeMs = ABANDONED_SAVE_DELAY_MS,
    now = Date.now(),
    preparationId,
    services,
}: CleanupAbandonedSavesParams): Promise<Array<string>> => {
    const candidates = readPendingSaves().filter(save => (
        (preparationId === undefined || save.preparationId === preparationId) &&
        now - save.updatedAt >= minAgeMs
    ));
    const deletedPreparationIds: Array<string> = [];

    for (const save of candidates) {
        const remaining = await deleteAbandonedSave(save, services);

        // Re-read: another tab may have changed the records meanwhile
        const others = readPendingSaves().filter(item => item.preparationId !== save.preparationId);
        const current = readPendingSaves().find(item => item.preparationId === save.preparationId);
        if (current && current.updatedAt !== save.updatedAt) {
            // A new attempt was recorded meanwhile: it owns the record now
            continue;
        }
        writePendingSaves(remaining ? [...others, remaining] : others);

        if (!remaining && save.isNewPreparation) {
            deletedPreparationIds.push(save.preparationId);
        }
    }

    return (deletedPreparationIds);
};
