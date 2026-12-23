import { FILES } from "@/modules/files";
import { CIPHER_CONTEXTS, encryptField, handleServicesConcurrency, prepareCompressedChunks } from "@/utils";

const runS3 = handleServicesConcurrency(3);

/** Attempts for one actions upload (each attempt uses a fresh uploadId, so chunks of a failed attempt are never mixed in). */
const ACTIONS_UPLOAD_ATTEMPTS = 2;
/** Sent to the presign route instead of the real file name: the server ignores it (the S3 key is random). */
const PRESIGN_FILE_NAME = "document.pdf";

type UploadActionChunksParams = {
    /** Encrypted actions (output of encryptActions) */
    readonly actions: string;
    readonly fileId: string;
    readonly preparationId: string;
};
/**
 * Uploads the encrypted actions of a file in gzipped chunks. Once every chunk is received the server replaces the
 * whole actions of the file, so the upload is idempotent and safe to retry. Throws when it still fails after retrying.
 */
export const uploadActionChunks = async ({ actions, fileId, preparationId }: UploadActionChunksParams) => {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= ACTIONS_UPLOAD_ATTEMPTS; attempt++) {
        try {
            const chunks = await prepareCompressedChunks(actions);
            const responses = await Promise.all(chunks.map(chunk => FILES.postActionChunk({ preparationId, fileId, body: chunk })));

            const failedResponse = responses.find(response => !response.success);
            if (failedResponse && !failedResponse.success) {
                throw new Error(`An error occured while uploading the file actions: ${failedResponse.message}`);
            }

            const isCompleted = responses.some(response => (
                response.success && "completed" in response.data && response.data.completed
            ));
            if (!isCompleted) {
                throw new Error("Did not succeed to upload all the actions chunks");
            }

            return;
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError;
};

type UploadFileParams = {
    /** Encrypted actions (output of encryptActions with `id`) */
    readonly actions: string;
    readonly contentType: string;
    /** Encrypted PDF (output of encryptPdfFile with `id`) */
    readonly file: File;
    readonly filePath: string;
    /** Client file id: the PdfFile row is created with it (server id = client id), name and path are bound to it */
    readonly id: string;
	readonly language?: string;
    readonly name: string;
    /**
     * Called as soon as the PdfFile row exists server-side, before its actions are uploaded: callers keep this id to
     * resume (re-send the actions) instead of creating a duplicate on retry, and record it right away so the file is
     * deleted if the save is abandoned (B25).
     */
    readonly onFileCreated?: (pdfFileId: string) => void;
    readonly preparationId: string;
    /** Encrypts the file name and path before they are sent (they are stored encrypted, never in clear) */
    readonly userKey: CryptoKey;
};
/**
 * Uploads a new file: encrypted PDF to S3, PdfFile row (API), then its actions in chunks.
 * Not atomic: if the actions upload fails, the PdfFile row exists with empty actions (see `onFileCreated`).
 */
export const uploadFile = async ({
    actions,
    contentType,
    file,
    filePath,
    id,
	language,
    name,
    onFileCreated,
    preparationId,
    userKey,
}: UploadFileParams) => {
    // a) PUT S3 (pool S3)
    const s3Res = await runS3(() => FILES.upload({
        contentType,
        file,
        fileName: PRESIGN_FILE_NAME,
    }));
    if (!s3Res.success) {
        throw new Error(`S3 upload failed for "${name}": ${s3Res.message}`);
    }

    // b) Création PdfFile (DB)
    const pdfRes = await FILES.postPdf({
        filePath: await encryptField(userKey, filePath, CIPHER_CONTEXTS.filePath(id)),
        id,
        language,
        name: await encryptField(userKey, name, CIPHER_CONTEXTS.fileName(id)),
        preparationId,
        s3Key: s3Res.data.key,
    });
    if (!pdfRes.success) {
        // B25: no file row points to the uploaded object: delete it (best effort; the server refuses if a row was
        // created after all, e.g. a lost response)
        await FILES.deleteS3(s3Res.data.key)
            .then((response) => {
                if (!response.success) console.error(`The orphan S3 object of "${name}" could not be deleted: ${response.message}`);
            })
            .catch((error) => console.error(`The orphan S3 object of "${name}" could not be deleted.\nError: `, error));
        throw new Error(`postPdf failed for "${name}": ${pdfRes.message}`);
    }
    onFileCreated?.(pdfRes.data.id);
    // Everything was encrypted for `id`: a row under another id could never be read back
    if (pdfRes.data.id !== id) {
        throw new Error(`postPdf for "${name}" did not keep the client file id`);
    }

    // c) Actions (chunks, retried)
    await uploadActionChunks({ actions, fileId: id, preparationId });

    return (pdfRes.data);
};
