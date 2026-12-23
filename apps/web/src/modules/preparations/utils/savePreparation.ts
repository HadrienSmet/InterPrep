import { FilesActionsStore, FolderStructure, SavedVocabularyTerm } from "@repo/types";

import {
    CIPHER_CONTEXTS,
    CipherContext,
    decryptVocabularyTermsFromApiSafely,
    encryptActions,
    encryptField,
    encryptPdfFile,
    encryptVocabularyTermsForApi,
    isNotFoundError,
    restoreUnreadableField,
    safeJsonParse,
    UNREADABLE_FIELD_KEYS,
    VocToPost,
} from "@/utils";

import { FILES } from "@/modules/files";
import { fetchFileContent, isPdfMetadata, NewFile } from "@/modules/folders";
import { PDF_TYPE, uploadActionChunks, uploadFile } from "@/modules/pdf";
import { VOCABULARY } from "@/modules/vocabulary";

import { patch as patchTitle } from "../services";

import { isUnsavedTerm, PreparationPatch } from "./diffPreparations";

/**
 * Client file id (the random temporary id a file gets when dropped) → id of the PdfFile created server-side.
 * Files are created with their client id, so both ids are equal (the mapping is kept as the record of created rows).
 * Kept across save attempts: a retry reuses the file created by a previous (failed) attempt instead of uploading it
 * again; if the user abandons the save, these files are deleted (see pendingSaves.ts).
 */
export type UploadedFileIds = Map<string, string>;

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Value to send for a field that may have come unreadable from the API (S8). Anti-laundering (plan §13, WP-02 review):
 * a restored raw value is sent back exactly as received, never through `encryptField`, which would turn a value
 * injected server-side (plaintext, v1 envelope) into a genuine bound envelope; the server refuses it instead.
 */
const encryptOrRestore = async (userKey: CryptoKey, fieldKey: string, value: string, context: CipherContext): Promise<string> => {
    const restored = restoreUnreadableField(fieldKey, value);

    return (restored !== value ? restored : encryptField(userKey, value, context));
};

type SavedTermToPost =
    & Omit<SavedVocabularyTerm, "id">
    & { readonly id?: string; };
/**
 * New terms get their source text as temporary client id: it must not be sent (the server would look it up).
 * Their `clientId` is kept: it makes the creation idempotent server-side.
 */
export const toTermsToPost = (terms: Array<SavedVocabularyTerm>): Array<SavedTermToPost> => (
    terms.map(term => {
        if (term.id === term.occurrence.text) {
            const { id: _id, ...termWithoutId } = term;

            return (termWithoutId);
        }

        return (term);
    })
);

type PersistPreparationPatchParams = {
    /**
     * Called as soon as a new file exists server-side (before its actions are uploaded), with every file created so
     * far: the caller records them right away, so they are cleaned up even if the tab is closed mid-save (B25).
     */
    readonly onFileCreated?: (uploadedFileIds: UploadedFileIds) => void;
    readonly patch: PreparationPatch;
    readonly preparationId: string;
    readonly uploadedFileIds: UploadedFileIds;
    readonly userKey: CryptoKey;
    readonly workspaceId: string;
};
export type PersistPreparationPatchOutput = {
    /** One message per failed step; empty when everything was saved */
    readonly errors: Array<string>;
};
/**
 * Sends a preparation patch, step by step, without stopping at the first failure. Order matters:
 *  1. title, 2. new files (they need server ids before anything references them), 3. existing files (actions +
 *  metadata), 4. deleted files, 5. detached terms, 6. created/updated terms — last and only if everything else
 *  succeeded, so a term is never sent pointing to a file that failed to upload.
 * Every step can be replayed safely by saving again with the same (unchanged) saved snapshot:
 * actions uploads replace the whole actions, metadata patches are idempotent, already created files are reused
 * (`uploadedFileIds`), deleting / detaching something already gone (404) counts as done and new terms carry a
 * `clientId` the server uses to reuse a term created by an attempt whose response was lost.
 */
export const persistPreparationPatch = async ({
    onFileCreated,
    patch,
    preparationId,
    uploadedFileIds,
    userKey,
    workspaceId,
}: PersistPreparationPatchParams): Promise<PersistPreparationPatchOutput> => {
    const errors: Array<string> = [];
    const runStep = async (label: string, step: () => Promise<void>) => {
        try {
            await step();
        } catch (error) {
            errors.push(`${label}: ${getErrorMessage(error)}`);
        }
    };

    // 1) Title
    if (patch.title) {
        const title = patch.title;
        await runStep("title", async () => {
            // S8: an unreadable title still showing the placeholder is sent back unchanged
            const encryptedTitle = await encryptOrRestore(
                userKey,
                UNREADABLE_FIELD_KEYS.preparationTitle(preparationId),
                title,
                CIPHER_CONTEXTS.preparationTitle(preparationId),
            );
            const response = await patchTitle({ preparationId, title: encryptedTitle, workspaceId });
            if (!response.success) throw new Error(response.message);
        });
    }

    // 2) New files
    const filesMetadataToPatch: Array<FILES.FileToPatch> = [];
    const newFiles = patch.files?.newFiles ?? [];
    const newFileIds = new Set(newFiles.map(newFile => newFile.pdfFile.id));
    const handleNewFile = async (newFile: NewFile) => {
        // The PdfFile row is created with the client id (server id = client id): PDF and actions are bound to it
        const clientId = newFile.pdfFile.id;
        const actions = await encryptActions(userKey, newFile.pdfFile.actions, clientId);
        const existingId = uploadedFileIds.get(clientId);

        if (existingId) {
            // Created by a previous attempt: only resend what may have failed or changed since.
            await uploadActionChunks({ actions, fileId: existingId, preparationId });
            filesMetadataToPatch.push({
                filePath: newFile.filePath,
                id: existingId,
                language: newFile.pdfFile.language,
                name: newFile.pdfFile.name,
            });
            return;
        }

        // A new file has its content in memory; a saved one (never expected here) is downloaded rather than lost
        const encryptedFile = await encryptPdfFile(await fetchFileContent(newFile.pdfFile, userKey), userKey, clientId);
        await uploadFile({
            actions,
            contentType: PDF_TYPE.type,
            file: encryptedFile,
            filePath: newFile.filePath,
            id: clientId,
            language: newFile.pdfFile.language,
            name: newFile.pdfFile.name,
            onFileCreated: (pdfFileId) => {
                uploadedFileIds.set(clientId, pdfFileId);
                onFileCreated?.(uploadedFileIds);
            },
            preparationId,
            userKey,
        });
    };
    await Promise.all(newFiles.map(newFile => runStep(`new file "${newFile.pdfFile.name}"`, () => handleNewFile(newFile))));

    // 3) Existing files: actions (replaced as a whole) then metadata
    for (const fileToPatch of patch.files?.filesToPatch ?? []) {
        if (fileToPatch.actions) {
            const rawActions = fileToPatch.actions;
            await runStep(`actions of file ${fileToPatch.id}`, async () => {
                const actions = await encryptActions(userKey, safeJsonParse(rawActions), fileToPatch.id);
                await uploadActionChunks({ actions, fileId: fileToPatch.id, preparationId });
            });
        }

        if (fileToPatch.filePath || fileToPatch.name || fileToPatch.language) {
            // Never send `actions` here: PATCH /files would store them in clear. Actions only go through the
            // encrypted chunk upload above.
            const { actions: _actions, ...metadata } = fileToPatch;
            filesMetadataToPatch.push(metadata);
        }
    }
    if (filesMetadataToPatch.length > 0) {
        await runStep("files metadata", async () => {
            // Name and path are stored encrypted (language stays in clear). S8: an unreadable name / path still
            // showing the placeholder is sent back unchanged
            const files: Array<FILES.FileToPatch> = [];
            for (const file of filesMetadataToPatch) {
                const filePath = file.filePath !== undefined
                    ? await encryptOrRestore(userKey, UNREADABLE_FIELD_KEYS.filePath(file.id), file.filePath, CIPHER_CONTEXTS.filePath(file.id))
                    : undefined;
                const name = file.name !== undefined
                    ? await encryptOrRestore(userKey, UNREADABLE_FIELD_KEYS.fileName(file.id), file.name, CIPHER_CONTEXTS.fileName(file.id))
                    : undefined;
                files.push({
                    ...file,
                    ...(filePath !== undefined ? { filePath } : {}),
                    ...(name !== undefined ? { name } : {}),
                });
            }
            const response = await FILES.patchApi({ body: { files }, preparationId });
            if (!response.success) throw new Error(response.message);
        });
    }

    // 4) Deleted files (a 404 means the file is already deleted). Their occurrences go with them server-side.
    await Promise.all((patch.files?.removedFileIds ?? []).map(fileId => runStep(`delete file ${fileId}`, async () => {
        const response = await FILES.deleteApi({ fileId, preparationId });
        if (!response.success && !isNotFoundError(response.message)) throw new Error(response.message);
    })));

    // 5) Detached terms (a 404 means the term is not linked anymore: already done)
    await Promise.all((patch.vocToRemove ?? []).map(termId => runStep(`detach term ${termId}`, async () => {
        const response = await VOCABULARY.detachFromPreparation({ preparationId, termId, workspaceId });
        if (!response.success && !isNotFoundError(response.message)) throw new Error(response.message);
    })));

    // 6) Created / updated terms
    if (patch.voc && patch.voc.length > 0) {
        if (errors.length > 0) {
            errors.push("vocabulary: not sent because a previous step failed");
            return ({ errors });
        }

        const terms = patch.voc;
        await runStep("vocabulary", async () => {
            const termsToPost = toTermsToPost(terms).map(term => {
                const pdfFileId = term.occurrence.pdfFileId;
                const serverFileId = uploadedFileIds.get(pdfFileId);

                if (serverFileId) {
                    return ({ ...term, occurrence: { ...term.occurrence, pdfFileId: serverFileId } });
                }
                if (newFileIds.has(pdfFileId)) {
                    throw new Error(`term "${term.occurrence.text}" belongs to a file that was not uploaded`);
                }
                if (!pdfFileId) {
                    // The server rejects (404) an occurrence that doesn't point to a file of the preparation.
                    throw new Error(`term "${term.occurrence.text}" has no file`);
                }

                return (term);
            });
            // Bound to each term (a new term: its clientId) and occurrence; unreadable values are sent back unchanged (S8)
            const encryptedTerms = await encryptVocabularyTermsForApi(userKey, termsToPost as Array<VocToPost>, { bound: true }) as Array<SavedVocabularyTerm>;
            const response = await VOCABULARY.postBulk({ preparationId, terms: encryptedTerms, workspaceId });
            if (!response.success) throw new Error(response.message);
        });
    }

    return ({ errors });
};

type SavedContent = {
    readonly folders: Array<FolderStructure>;
    readonly foldersActions: FilesActionsStore;
    readonly vocabulary: Array<SavedVocabularyTerm>;
};
/** Folders with the client file ids replaced by the server ids (new objects only where something changed) */
export const remapFolderIds = (folders: Array<FolderStructure>, uploadedFileIds: UploadedFileIds): Array<FolderStructure> => {
    if (uploadedFileIds.size === 0) {
        return (folders);
    }

    const remapStructure = (structure: FolderStructure): FolderStructure => {
        const output: FolderStructure = {};

        for (const [key, value] of Object.entries(structure)) {
            if (isPdfMetadata(value)) {
                const serverId = uploadedFileIds.get(value.id);
                output[key] = serverId ? { ...value, id: serverId } : value;
                continue;
            }

            output[key] = remapStructure(value);
        }

        return (output);
    };

    return (folders.map(remapStructure));
};
/** Actions store re-keyed with the server file ids */
export const remapActionIds = (foldersActions: FilesActionsStore, uploadedFileIds: UploadedFileIds): FilesActionsStore => {
    if (uploadedFileIds.size === 0) {
        return (foldersActions);
    }

    const output: FilesActionsStore = {};
    for (const [fileId, actions] of Object.entries(foldersActions)) {
        output[uploadedFileIds.get(fileId) ?? fileId] = actions;
    }

    return (output);
};
const remapTermFileId = <T extends SavedVocabularyTerm>(term: T, uploadedFileIds: UploadedFileIds): T => {
    const serverId = uploadedFileIds.get(term.occurrence.pdfFileId);

    return (serverId ? { ...term, occurrence: { ...term.occurrence, pdfFileId: serverId } } : term);
};

/**
 * Replaces client file ids by the ids the server gave to the uploaded files, in the folders, the actions store
 * and the vocabulary occurrences, so later saves address the right PdfFile rows. Returns new objects only where
 * something changed.
 */
export const applyUploadedFileIds = (content: SavedContent, uploadedFileIds: UploadedFileIds): SavedContent => {
    if (uploadedFileIds.size === 0) {
        return (content);
    }

    return ({
        folders: remapFolderIds(content.folders, uploadedFileIds),
        foldersActions: remapActionIds(content.foldersActions, uploadedFileIds),
        vocabulary: content.vocabulary.map(term => remapTermFileId(term, uploadedFileIds)),
    });
};

type CreateLiveTermRebaserParams = {
    /** Files deleted by the save: their terms left the preparation */
    readonly removedFileIds: Array<string>;
    /** Vocabulary of the new saved snapshot (as re-fetched from the server: real ids, `clientId` of new terms) */
    readonly saved: Array<SavedVocabularyTerm>;
    /** Vocabulary as it was sent (live state when the save started) */
    readonly sent: Array<SavedVocabularyTerm>;
    readonly uploadedFileIds: UploadedFileIds;
};
/**
 * B20: after a save, the live state is rebased instead of being reset to the snapshot, so edits made while the save
 * was running are kept (the next diff, against the new snapshot, includes them). Returns the mapper applied to each
 * live term (null = drop it):
 *  - unchanged since it was sent → the saved term (server id);
 *  - changed during the save → kept as is, with the server id of the term it became and the server file id;
 *  - added during the save → kept (still unsaved, only the file id is remapped);
 *  - pointing to a file deleted by the save → dropped (it left the preparation server-side).
 * New terms are matched to their server row by `clientId` (B21: undo / removal then targets the real id).
 */
export const createLiveTermRebaser = ({ removedFileIds, saved, sent, uploadedFileIds }: CreateLiveTermRebaserParams) => {
    const removed = new Set(removedFileIds);
    const savedByClientId = new Map(saved.filter(term => term.clientId).map(term => [term.clientId, term]));
    const savedById = new Map(saved.map(term => [term.id, term]));
    const sentById = new Map(sent.map(term => [term.id, term]));

    return (liveTerm: SavedVocabularyTerm): SavedVocabularyTerm | null => {
        if (removed.has(liveTerm.occurrence.pdfFileId)) {
            return (null);
        }

        const savedTerm = (liveTerm.clientId ? savedByClientId.get(liveTerm.clientId) : undefined)
            ?? (isUnsavedTerm(liveTerm) ? undefined : savedById.get(liveTerm.id));
        const sentTerm = sentById.get(liveTerm.id);

        if (savedTerm && sentTerm && JSON.stringify(sentTerm) === JSON.stringify(liveTerm)) {
            return (savedTerm);
        }

        const remapped = remapTermFileId(liveTerm, uploadedFileIds);

        return (savedTerm ? { ...remapped, id: savedTerm.id } : remapped);
    };
};

type RebaseNewPreparationLiveStateParams = {
    /** Live editing state at the end of the first save */
    readonly live: SavedContent & { readonly title: string; };
    /** Vocabulary of the saved snapshot (re-fetched from the server) */
    readonly saved: Array<SavedVocabularyTerm>;
    /** Vocabulary as it was sent */
    readonly sent: Array<SavedVocabularyTerm>;
    readonly uploadedFileIds: UploadedFileIds;
};
/**
 * B25: live state carried over to the editor opened after the FIRST save of a new preparation (the navigation
 * remounts it), so edits made while it was uploading are not lost: client file ids → server ids, terms rebased like
 * after a patch (B20). The next save diffs it against the saved snapshot and sends those edits.
 */
export const rebaseNewPreparationLiveState = ({ live, saved, sent, uploadedFileIds }: RebaseNewPreparationLiveStateParams) => {
    const rebaseTerm = createLiveTermRebaser({ removedFileIds: [], saved, sent, uploadedFileIds });
    const vocabulary: Array<SavedVocabularyTerm> = [];
    for (const term of live.vocabulary) {
        const rebased = rebaseTerm(term);
        if (rebased) vocabulary.push(rebased);
    }

    return ({
        folders: remapFolderIds(live.folders, uploadedFileIds),
        foldersActions: remapActionIds(live.foldersActions, uploadedFileIds),
        title: live.title,
        vocabulary,
    });
};

/**
 * Terms as the server stores them now (real ids, encrypted occurrences decrypted), or null if they can't be fetched.
 * An undecryptable value becomes `unreadablePlaceholder` (A11).
 */
export const fetchSavedVocabulary = async (workspaceId: string, preparationId: string, userKey: CryptoKey, unreadablePlaceholder: string) => {
    const response = await VOCABULARY.getAllFromPreparation(workspaceId, preparationId);
    if (!response.success) {
        return (null);
    }

    return (decryptVocabularyTermsFromApiSafely(userKey, response.data, unreadablePlaceholder, { bound: true }));
};
