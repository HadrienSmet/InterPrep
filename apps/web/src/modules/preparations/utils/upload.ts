import { FilesActionsStore, FolderStructure, VocabularyTerm } from "@repo/types";

import { handleServicesConcurrency } from "@/utils";

import { uploadActionChunks, uploadFile } from "@/modules/pdf";
import { VOCABULARY } from "@/modules/vocabulary";

import { prepareJobs } from "./prepareJobs";
import { UploadedFileIds } from "./savePreparation";

const runAPI = handleServicesConcurrency(5);

/** Progress of the upload of a new preparation, kept across attempts so a retry resumes instead of duplicating. */
export type PreparationUploadProgress = {
    /** Client file id → server PdfFile id, for every file whose row was created */
    readonly fileIds: UploadedFileIds;
    /** Client ids of the files whose actions and vocabulary terms were fully sent */
    readonly completedFileIds: Set<string>;
};
export const createUploadProgress = (): PreparationUploadProgress => ({
    completedFileIds: new Set(),
    fileIds: new Map(),
});

type UploadPreparationParams = {
    readonly folders: Array<FolderStructure>;
    readonly foldersActions: FilesActionsStore;
    readonly preparationId: string;
    readonly progress?: PreparationUploadProgress;
    readonly rootFolderId?: string;
    readonly userKey: CryptoKey;
    readonly vocabularyTerms: Array<VocabularyTerm>;
    readonly workspaceId: string;
};
/**
 * Uploads every file of a new preparation (S3 + PdfFile + actions) and its vocabulary terms.
 * Every file is attempted even if another one fails; failures are thrown together at the end.
 * Resuming with the same `progress` skips completed files and reuses the PdfFile rows already created
 * (only their actions and terms are sent again), so retrying never duplicates files or terms.
 */
export const uploadPreparation = async ({
    folders,
    foldersActions,
    preparationId,
    progress = createUploadProgress(),
    userKey,
    vocabularyTerms,
    workspaceId,
}: UploadPreparationParams) => {
    // 1) Aplatir les jobs (un job par PDF)
    const jobs = await prepareJobs(folders, foldersActions, preparationId, userKey, vocabularyTerms);
    const errors: Array<string> = [];

    // 2) Traiter chaque job via un pool d'API (et sous-pool S3)
    await Promise.all(jobs.map(job => (runAPI(async () => {
        if (progress.completedFileIds.has(job.clientFileId)) return;

        try {
            let pdfFileId = progress.fileIds.get(job.clientFileId);

            if (pdfFileId) {
                await uploadActionChunks({ actions: job.pdf.actions, fileId: pdfFileId, preparationId });
            } else {
                const fileRes = await uploadFile({
                    ...job.s3,
                    ...job.pdf,
                    onFileCreated: (createdId) => progress.fileIds.set(job.clientFileId, createdId),
                    userKey,
                });
                pdfFileId = fileRes.id;
            }

            if (job.terms.length) {
                const terms = job.terms.map(t => ({
                    ...t,
                    id: undefined,
                    occurrence: { ...t.occurrence, pdfFileId: pdfFileId },
                }));
                const termsRes = await VOCABULARY.postBulk({
                    preparationId,
                    terms,
                    workspaceId,
                });
                if (!termsRes.success) {
                    throw new Error(`vocabulary: ${termsRes.message}`);
                }
            }

            progress.completedFileIds.add(job.clientFileId);
        } catch (error) {
            errors.push(`"${job.pdf.name}": ${error instanceof Error ? error.message : String(error)}`);
        }
    }))));

    if (errors.length > 0) {
        throw new Error(`Preparation partially uploaded. ${errors.join(" | ")}`);
    }
};
