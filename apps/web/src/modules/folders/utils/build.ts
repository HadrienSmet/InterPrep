import { FilesActionsStore, FolderStructure } from "@repo/types";

import { FILES } from "@/modules/files";
import {
	base64ToBytes,
	CIPHER_CONTEXTS,
	CipherContext,
	decoder,
	decryptField,
	decryptFieldOrPlaceholder,
	decryptActions,
	gunzipBytes,
    handleServicesConcurrency,
	UNREADABLE_FIELD_KEYS,
} from "@/utils";

const handleFileActions = async (preparationId: string, fileId: string, userKey: CryptoKey) => {
	const response = await FILES.getActions(preparationId, fileId);
	if (!response.success) {
		throw new Error(response.message);
	}

	const actionsB64 = response.data.actions;
	// A file whose actions upload failed is created with empty actions: load it without annotations
	// instead of failing the whole preparation.
	if (!actionsB64) {
		return ({});
	}

	const compressedBytes = base64ToBytes(actionsB64);
	const jsonBytes = await gunzipBytes(compressedBytes);
	const jsonString = decoder.decode(jsonBytes);

	return (decryptActions(userKey, jsonString, fileId));
};

type HandleFileParams = {
	readonly foldersActions: FilesActionsStore;
	readonly item: FILES.FileApiResponse;
	readonly preparationId: string;
	readonly userKey: CryptoKey;
};
/** Only the actions are loaded here: the pdf content is downloaded when the file is opened (`fetchFileContent`). */
const handleFile = async ({ foldersActions, item, preparationId, userKey }: HandleFileParams) => {
	foldersActions[item.id] = await handleFileActions(preparationId, item.id, userKey);

    return (item);
};

const limit = handleServicesConcurrency(4);

/**
 * Decrypts the name and path of every file (bound `enc:v2:` values of that file only) and sorts them by path:
 * the server can't order encrypted paths anymore, so the order it used to give is restored here.
 * With `unreadablePlaceholder`, a name / path that cannot be decrypted is replaced by it (A11) instead of failing the
 * whole preparation: the file is shown in a folder named after the placeholder, its name suffixed with its id so two
 * unreadable files never collide in the tree.
 */
export const decryptFilesMetadata = async (
	userKey: CryptoKey,
	files: Array<FILES.FileApiResponse>,
	unreadablePlaceholder?: string,
): Promise<Array<FILES.FileApiResponse>> => {
	// S8: unreadable values are remembered so saving the file never sends the placeholder in their place
	// Bound reads: a name / path moved from another file is unreadable. Key and context are built lazily so a non-UUID id
	// from the API gives the placeholder instead of failing the list
	const decryptValue = async (value: string, placeholder: string, fieldKey: () => string, context: () => CipherContext) => (
		unreadablePlaceholder === undefined
			? decryptField(userKey, value, context())
			: (await decryptFieldOrPlaceholder(userKey, value, placeholder, fieldKey, context)).value
	);
	const decrypted: Array<FILES.FileApiResponse> = [];
	for (const file of files) {
		decrypted.push({
			...file,
			filePath: file.filePath
				? await decryptValue(file.filePath, `/${unreadablePlaceholder}`, () => UNREADABLE_FIELD_KEYS.filePath(file.id), () => CIPHER_CONTEXTS.filePath(file.id))
				: file.filePath,
			name: await decryptValue(file.name, `${unreadablePlaceholder} (${file.id.slice(-6)})`, () => UNREADABLE_FIELD_KEYS.fileName(file.id), () => CIPHER_CONTEXTS.fileName(file.id)),
		});
	}

	return (decrypted.sort((first, second) => {
		const firstPath = first.filePath ?? "";
		const secondPath = second.filePath ?? "";
		if (firstPath === secondPath) return (0);

		return (firstPath < secondPath ? -1 : 1);
	}));
};

/**
 * Loads a saved preparation: decrypts the actions (API) of every file, then rebuilds the folder tree from each file's
 * `filePath` (folders are not stored server-side). The PDFs themselves are not downloaded: each file keeps its `s3Key`
 * and its content is loaded when it is opened (A15).
 * Files without folder are grouped in their own top-level tree, always first, whatever the API order.
 */
export const buildFoldersStructure = async (preparationId: string, userKey: CryptoKey, unreadablePlaceholder?: string) => {
    const foldersStructures: Array<FolderStructure> = [];
    let looseFilesStructure: FolderStructure | null = null;

    const pdfFilesResponse = await FILES.getAllApi(preparationId);
    if (!pdfFilesResponse.success) {
        throw new Error(pdfFilesResponse.message);
    }

    const files = await decryptFilesMetadata(userKey, pdfFilesResponse.data, unreadablePlaceholder);
    const foldersActions: FilesActionsStore = {};

    const hydrated = await Promise.all(files.map(item => limit(() => handleFile({ item, foldersActions, preparationId, userKey }))));

    for (const fileData of hydrated) {
        const { id, filePath, language, name, s3Key } = fileData;
        const parts = filePath ? filePath.split("/").filter(Boolean) : [];

        let currentLevel: FolderStructure;

        // Trouve ou crée la racine correspondante
        if (parts.length === 0) {
            // File without folder → dedicated structure, never mixed with a named root
            looseFilesStructure ??= {};
            currentLevel = looseFilesStructure;
        } else {
            // essaie de retrouver la racine correspondante sinon crée une nouvelle
            const rootName = parts[0];
            let root = foldersStructures.find((savedFolderStructure) => rootName in savedFolderStructure);
            if (!root) {
                root = { [rootName]: {} };
                foldersStructures.push(root);
            }
            currentLevel = root[rootName] as FolderStructure;

            // crée récursivement les sous-dossiers
            for (let i = 1; i < parts.length; i++) {
                const folder = parts[i];
                if (!(folder in currentLevel)) {
                    currentLevel[folder] = {};
                }
                currentLevel = currentLevel[folder] as FolderStructure;
            }
        }

        // insère le PdfFile
        currentLevel[name] = { id, language: language ?? undefined, name, s3Key };
    }

    if (looseFilesStructure) {
        foldersStructures.unshift(looseFilesStructure);
    }

    return ({ foldersActions, foldersStructures });
};
