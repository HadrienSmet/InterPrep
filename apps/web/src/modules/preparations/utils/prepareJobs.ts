import { FilesActionsStore, FolderStructure, VocabularyTerm } from "@repo/types";

import { FILES } from "@/modules/files";
import { fetchFileContent, isPdfMetadata } from "@/modules/folders";
import { PDF_TYPE } from "@/modules/pdf";
import { encryptActions, encryptPdfFile, encryptVocabularyTermsForApi, VocToPost } from "@/utils";

type PdfFileJob = 
	& Omit<FILES.PostPdfParams, "s3Key">
	& { readonly actions: string; };
type FlatJob = {
    /** Id of the file in the client state (before upload) */
    clientFileId: string;
    pdf: PdfFileJob;
    s3: FILES.UploadParams;
    terms: Array<VocToPost>;
};
type Queue = { path: string; node: FolderStructure; };

const FIRST_LEVEL_PATH = "";

const handleFirstPathChar = (path: string) => (
	path.startsWith("/")
        ? path
        // Happens on file at root
        : `/${path}`
);

/**
 * Flatten Array<FolderStructure> into a list of jobs to:
 *  - create PdfFile and VocabularyTerms and FileActions,
 *  - to store File in S3 bucket
 */
export const prepareJobs = async (
    folders: Array<FolderStructure>,
    foldersActions: FilesActionsStore,
    preparationId: string,
    userKey: CryptoKey,
    vocabularyTerms: Array<VocabularyTerm> = []
): Promise<Array<FlatJob>> => {
    const jobs: Array<FlatJob> = [];

    const queue: Array<Queue> = folders.map(node => ({ path: FIRST_LEVEL_PATH, node }));

    while (queue.length) {
        const { path, node } = queue.shift()!;

        for (const [name, value] of Object.entries(node)) {
            if (isPdfMetadata(value)) {
                const fullPath = path ? `${path}/${value.name}` : `/${value.name}`;
                const filePath = path;

                const getTems = async (voc: Array<VocabularyTerm>) => {
                    const filtered = voc.filter(t => {
                        const occFilePath = handleFirstPathChar(t.occurrence.filePath);
                        const safePath = handleFirstPathChar(fullPath)

                        return (occFilePath === safePath);
                    });

					// New terms only: the temporary id (source text) is dropped, values are bound to the term's clientId
					// and to the client file id, which the PdfFile row is created with
					const toPost = filtered.map(t => ({
						...t,
						id: undefined,
						occurrence: { ...t.occurrence, pdfFileId: value.id },
					}));
					const encrypted = await encryptVocabularyTermsForApi(userKey, toPost, { bound: true });

					return (encrypted);
                };

                const terms = await getTems(vocabularyTerms);
				const actions = await encryptActions(userKey, foldersActions[value.id] ?? {}, value.id);
				// A new file has its content in memory; a saved one (never expected here) is downloaded rather than lost
				const file = await encryptPdfFile(await fetchFileContent(value, userKey), userKey, value.id);

                jobs.push({
                    clientFileId: value.id,
                    pdf: {
                        actions,
                        filePath,
                        id: value.id,
						language: value.language,
                        name: value.name,
                        preparationId,
                    },
                    s3: {
                        contentType: PDF_TYPE.type,
                        file,
                        fileName: value.name,
                    },
                    terms,
                });

                continue;
            }

            const childPath = path
                ? `${path}/${name}`
                : name;
            queue.push({ path: childPath, node: value });
        }
    }

    return (jobs);
};
