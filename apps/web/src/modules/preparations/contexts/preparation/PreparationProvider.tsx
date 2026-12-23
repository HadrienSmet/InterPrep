import { PropsWithChildren, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { CIPHER_CONTEXTS, encryptField } from "@/utils";

import { useAuth } from "@/modules/auth";
import { FILES } from "@/modules/files";
import { useFoldersActions, useFoldersManager } from "@/modules/folders";
import { useLocaleNavigate } from "@/modules/router";
import { useVocabulary } from "@/modules/vocabulary";
import { useWorkspaces } from "@/modules/workspace";

import { create, remove as removePreparation } from "../../services";
import { ClientPreparation, SavedPreparation } from "../../types";
import {
    applyUploadedFileIds,
    cleanupAbandonedSaves,
    clearPendingSave,
    createLiveTermRebaser,
    createUploadProgress,
    diffPreparations,
    fetchSavedVocabulary,
    getPendingSave,
    PendingSaveServices,
    persistPreparationPatch,
    PreparationUploadProgress,
    rebaseNewPreparationLiveState,
    recordPendingSave,
    remapActionIds,
    remapFolderIds,
    touchPendingSave,
    UploadedFileIds,
    uploadPreparation,
} from "../../utils";

import { usePreparations } from "../preparations";

import { PreparationContext, SavePreparationParams } from "./PreparationContext";

export const DEFAULT_TITLE = "Default title";

/** A running save refreshes its pending record at this pace, so other tabs never see it as abandoned */
const PENDING_SAVE_REFRESH_MS = 60 * 1000;
// Wrapped in functions: modules import each other in a cycle, FILES may not be initialised yet at load time
const PENDING_SAVE_SERVICES: PendingSaveServices = {
    deleteFile: (params) => FILES.deleteApi(params),
    deletePreparation: (params) => removePreparation(params),
};

type PendingCreation = {
    readonly id: string;
    readonly progress: PreparationUploadProgress;
    readonly title: string;
};
type PendingPatch = {
    readonly preparationId: string;
    readonly uploadedFileIds: UploadedFileIds;
};

type PreparationProviderProps =
	& { readonly isNew: boolean; }
	& PropsWithChildren
/**
 * Saves preparations. `createPreparation` uploads everything (encrypted PDFs to S3, metadata, chunked actions,
 * vocabulary); `patchPreparation` diffs against the saved snapshot and only sends what changed.
 * Saving is not atomic (no transaction across S3 / API calls): on failure the saved snapshot is left untouched,
 * `saveError` is set and what was already created server-side is remembered, so saving again resumes without
 * duplicating files or terms. If the user abandons a failed save, what it created is deleted (pendingSaves.ts).
 * After a successful patch the live state is rebased, not reset, so edits made during the save are kept (B20).
 * Flow: docs/architecture.md#4-saving-a-preparation.
 */
export const PreparationProvider = ({ children, isNew }: PreparationProviderProps) => {
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [title, setTitle] = useState("");

    /** Preparation created by a failed creation attempt: the next attempt reuses it instead of creating another one */
    const pendingCreationRef = useRef<PendingCreation | null>(null);
    /** Files created by a failed patch attempt */
    const pendingPatchRef = useRef<PendingPatch | null>(null);
    /** Prevents concurrent saves (double click), which would upload the same new files twice */
    const isSavingRef = useRef(false);

    const { userKey } = useAuth();
    const { foldersActions, setFoldersActions } = useFoldersActions();
    const { foldersStructure, setFoldersStructure } = useFoldersManager();
	const location = useLocation();
	const navigate = useLocaleNavigate();
    const {
        addPreparation,
        patchPreparation: patchContext,
        selectedPreparation,
        selectedPreparationLiveState,
        selectedPreparationLoadKey,
    } = usePreparations();
    const { t } = useTranslation();
    const { groupedVocabulary, mapTerms } = useVocabulary();
    const { currentWorkspace } = useWorkspaces();

    /** Latest live state, read when the first save of a new preparation ends (B25: edits made meanwhile are kept) */
    const liveStateRef = useRef({ folders: foldersStructure, foldersActions, groupedVocabulary, title });
    liveStateRef.current = { folders: foldersStructure, foldersActions, groupedVocabulary, title };

    /** Deletes, best effort, what an abandoned save of `preparationId` created */
    const cleanupAbandonedSave = (preparationId: string) => {
        cleanupAbandonedSaves({ minAgeMs: 0, preparationId, services: PENDING_SAVE_SERVICES })
            .catch((error) => console.error("An abandoned save could not be cleaned up.\nError: ", error));
    };

    const runSave = async (preparationIdToRefresh: () => string | undefined, save: () => Promise<void>) => {
        if (isSavingRef.current) return;

        isSavingRef.current = true;
        setIsSaving(true);
        setSaveError(null);
        const refreshInterval = setInterval(() => {
            const preparationId = preparationIdToRefresh();
            if (preparationId) touchPendingSave(preparationId);
        }, PENDING_SAVE_REFRESH_MS);
        try {
            await save();
        } catch (error) {
            console.error(error);
            setSaveError(error instanceof Error ? error.message : String(error));
        } finally {
            clearInterval(refreshInterval);
            isSavingRef.current = false;
            setIsSaving(false);
        }
    };

    const createPreparation = ({
        folders,
        foldersActions,
        rootFolderId,
        title,
        vocabularyTerms,
    }: SavePreparationParams) => runSave(() => pendingCreationRef.current?.id, async () => {
        if (!userKey) {
            throw new Error("Create preparation impossible - No userKey");
        }

        const workspaceId = currentWorkspace!.id;

        // The partial preparation of a previous attempt was cleaned up meanwhile (abandoned for too long): start over
        if (pendingCreationRef.current && !getPendingSave(pendingCreationRef.current.id)) {
            pendingCreationRef.current = null;
        }

        if (!pendingCreationRef.current) {
            // Client id (plan ciphertext-binding §4.3): the title is bound to the row before it exists
            const preparationId = crypto.randomUUID();
            const prepRes = await create({
                body: { id: preparationId, title: await encryptField(userKey, title, CIPHER_CONTEXTS.preparationTitle(preparationId)) },
                workspaceId,
            });

            if (!prepRes.success) {
                throw new Error("An error occured while creating preparation");
            }

            pendingCreationRef.current = {
                id: prepRes.data.id,
                progress: createUploadProgress(),
                // The server echoes the encrypted title: keep the plaintext one
                title,
            };
            // Until everything is uploaded this preparation is partial: deleted if the save is abandoned
            recordPendingSave({ fileIds: [], isNewPreparation: true, preparationId: prepRes.data.id, workspaceId });
        }
        const pending = pendingCreationRef.current;

        await uploadPreparation({
            folders,
            foldersActions,
            preparationId: pending.id,
            progress: pending.progress,
            rootFolderId: rootFolderId ?? "root",
            userKey,
            vocabularyTerms,
            workspaceId,
        });

        // Everything is saved: the snapshot uses the server ids so later patches address the right rows.
        const saved = applyUploadedFileIds({ folders, foldersActions, vocabulary: vocabularyTerms }, pending.progress.fileIds);
        const vocabulary = await fetchSavedVocabulary(workspaceId, pending.id, userKey, t("commons.unreadableItem")) ?? saved.vocabulary;
        pendingCreationRef.current = null;
        clearPendingSave(pending.id);

        // The navigation below remounts the editor: what was edited during the upload is carried over (B25)
        const live = liveStateRef.current;
        const liveState = rebaseNewPreparationLiveState({
            live: {
                folders: live.folders,
                foldersActions: live.foldersActions,
                title: live.title,
                vocabulary: live.groupedVocabulary.flatMap(group => group.terms),
            },
            saved: vocabulary,
            sent: vocabularyTerms,
            uploadedFileIds: pending.progress.fileIds,
        });

        const now = new Date().toISOString();
        addPreparation({
            createdAt: now,
            id: pending.id,
            folders: saved.folders,
            foldersActions: saved.foldersActions,
            title: pending.title,
            updatedAt: now,
            vocabulary,
        }, liveState);
		navigate(`/preparations${location.search}&pid=${pending.id}`);
    });
    const patchPreparation = (params: SavePreparationParams) => runSave(() => pendingPatchRef.current?.preparationId, async () => {
        const { old, ...updated } = params;
        const preparationId = selectedPreparation?.id;
        const workspaceId = currentWorkspace?.id;

        if (!old || !preparationId || !userKey || !workspaceId) return;

        const patch = diffPreparations({
            savedPreparation: old,
            updatedPreparation: updated,
        });

        // Files of a previous attempt are reused only if they were not cleaned up meanwhile (abandoned for too long)
        const isPendingPatchValid = pendingPatchRef.current?.preparationId === preparationId && (
            pendingPatchRef.current.uploadedFileIds.size === 0 || getPendingSave(preparationId) !== null
        );
        if (!isPendingPatchValid) {
            pendingPatchRef.current = { preparationId, uploadedFileIds: new Map() };
        }
        const { uploadedFileIds } = pendingPatchRef.current!;

        const { errors } = await persistPreparationPatch({
            // B25: a created file is recorded at once (not only after a failure), so closing the tab mid-save still
            // gets it cleaned up; a successful save clears the record below
            onFileCreated: (createdFileIds) => recordPendingSave({
                fileIds: [...createdFileIds.values()],
                isNewPreparation: false,
                preparationId,
                workspaceId,
            }),
            patch,
            preparationId,
            uploadedFileIds,
            userKey,
            workspaceId,
        });

        if (errors.length > 0) {
            // The snapshot stays as it was, so the next save sends the same (idempotent) changes again. The files
            // created so far are deleted if the user abandons the save.
            recordPendingSave({ fileIds: [...uploadedFileIds.values()], isNewPreparation: false, preparationId, workspaceId });
            throw new Error(`Preparation partially saved. ${errors.join(" | ")}`);
        }

        // The new snapshot is what was SENT (not the live state, which may have changed during the save)
        const removedFileIds = patch.files?.removedFileIds ?? [];
        const saved = applyUploadedFileIds({
            folders: updated.folders,
            foldersActions: updated.foldersActions,
            vocabulary: updated.vocabularyTerms.filter(term => !removedFileIds.includes(term.occurrence.pdfFileId)),
        }, uploadedFileIds);
        // New terms only get their ids server-side: reload them so a later removal can be sent.
        const vocabulary = patch.voc
            ? (await fetchSavedVocabulary(workspaceId, preparationId, userKey, t("commons.unreadableItem")) ?? saved.vocabulary)
            : saved.vocabulary;
        pendingPatchRef.current = null;
        clearPendingSave(preparationId);

        const savedPrep: SavedPreparation = {
            createdAt: old.createdAt,
            folders: saved.folders,
            foldersActions: saved.foldersActions,
            id: old.id,
            title: updated.title,
            updatedAt: new Date().toISOString(),
            vocabulary,
        };
        patchContext(old.id, savedPrep);

        // Rebase the live state on the new snapshot (B20): server ids replace the client ids, edits made during the
        // save stay (the next diff sends them), terms of deleted files go away
        const rebaseTerm = createLiveTermRebaser({ removedFileIds, saved: vocabulary, sent: updated.vocabularyTerms, uploadedFileIds });
        setFoldersStructure(live => remapFolderIds(live, uploadedFileIds));
        setFoldersActions(live => remapActionIds(live, uploadedFileIds));
        mapTerms(rebaseTerm);
    });

    // The live title follows the snapshot only when a preparation is (re)loaded, not after a save (B20); edited during
    // the first save of a new preparation, it is carried over (B25)
    useEffect(() => {
        setTitle(selectedPreparationLiveState?.title ?? selectedPreparation?.title ?? DEFAULT_TITLE);
    }, [selectedPreparationLoadKey]);
    // Another preparation was opened: a failed patch of the previous one is abandoned
    useEffect(() => {
        const pendingPatch = pendingPatchRef.current;
        if (!pendingPatch || isSavingRef.current || pendingPatch.preparationId === selectedPreparation?.id) return;

        pendingPatchRef.current = null;
        cleanupAbandonedSave(pendingPatch.preparationId);
    }, [selectedPreparation?.id]);
    // Leaving the editor abandons a failed save (a running one is left to finish; next load cleans it if needed)
    useEffect(() => () => {
        if (isSavingRef.current) return;

        const preparationId = pendingCreationRef.current?.id ?? pendingPatchRef.current?.preparationId;
        if (!preparationId) return;

        pendingCreationRef.current = null;
        pendingPatchRef.current = null;
        cleanupAbandonedSave(preparationId);
    }, []);

    const preparation: ClientPreparation = {
        folders: foldersStructure,
        id: selectedPreparation?.id ?? "",
        title,
        vocabulary: groupedVocabulary,
    };

    const value = {
        createPreparation,
		isNew,
        isSaving,
        patchPreparation,
        preparation,
        saveError,
        setTitle,
    };

    return (
        <PreparationContext.Provider value={value}>
            {children}
        </PreparationContext.Provider>
    );
};
