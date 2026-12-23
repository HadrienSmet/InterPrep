import { PdfMetadata } from "@repo/types";

import { FILES } from "@/modules/files";
import { decryptPdfFile } from "@/utils";

/** Decrypted contents kept in memory, the most recently opened first: enough to switch between a few files */
export const FILE_CONTENT_CACHE_SIZE = 3;

/**
 * Returns the decrypted content of a file: the one in memory for a file added in this session, otherwise its encrypted
 * content downloaded from S3 (`s3Key`) and decrypted with the user's key, bound to the file id.
 */
export const fetchFileContent = async (file: PdfMetadata, userKey: CryptoKey | null): Promise<File> => {
    if (file.file) return (file.file);
    if (!file.s3Key) throw new Error(`The content of the file ${file.id} is unknown`);
    if (!userKey) throw new Error("The session is locked: the file cannot be decrypted");

    const response = await FILES.getOneS3(file.s3Key, file.name);
    if (!response.success) throw new Error(response.message);

    // Bound to the file id: the bytes of another file served under this key fail to decrypt
    return (decryptPdfFile(response.data, userKey, file.id));
};

export type FileContentCache = {
    readonly get: (file: PdfMetadata) => Promise<File>;
};
/**
 * Loads the contents of saved files on demand, keyed by file id (the content of a saved file never changes).
 * Concurrent requests share one download; only the `size` most recently requested contents are kept, and a failed load
 * is forgotten so the next request retries. A file added in this session is returned as is, never cached.
 */
export const createFileContentCache = (
    load: (file: PdfMetadata) => Promise<File>,
    size = FILE_CONTENT_CACHE_SIZE,
): FileContentCache => {
    const entries = new Map<string, Promise<File>>();

    const get = (file: PdfMetadata) => {
        if (file.file) return (Promise.resolve(file.file));

        const cached = entries.get(file.id);
        if (cached) {
            // Most recently used last
            entries.delete(file.id);
            entries.set(file.id, cached);

            return (cached);
        }

        const loading = load(file);
        entries.set(file.id, loading);
        loading.catch(() => {
            if (entries.get(file.id) === loading) entries.delete(file.id);
        });

        for (const id of entries.keys()) {
            if (entries.size <= size) break;
            entries.delete(id);
        }

        return (loading);
    };

    return ({ get });
};
