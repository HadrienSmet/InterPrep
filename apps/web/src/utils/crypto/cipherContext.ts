import { encoder } from "./core";

/**
 * Location of an encrypted value, bound to its ciphertext as AES-GCM associated data (AAD). Moving a ciphertext to
 * another row, column or locale makes its decryption fail. Encryption contract (docs/security-and-encryption.md):
 * AAD = UTF-8 of `leonor/enc/v2:<Table>:<rowKey…>:<column>[:<locale>]`, pinned by vectors in src/test/crypto.ts.
 * Table and column are the Prisma model and field names (`pdf` and `actions` name the two binary payloads of a file).
 */
export type CipherContext = {
	readonly column: string;
	readonly locale?: string;
	readonly rowKey: ReadonlyArray<string>;
	readonly table: string;
};

const AAD_PREFIX = "leonor/enc/v2";
/** Every row is created with a client id (`crypto.randomUUID()`): lowercase UUID v4 only */
const ROW_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOCALE_PATTERN = /^[A-Za-z0-9_-]{1,35}$/;
const NAME_PATTERN = /^[A-Za-z]+$/;
/** Generic row key component check: never empty, never a ":" (the AAD stays unambiguous with a fixed arity) */
const ROW_KEY_COMPONENT_PATTERN = /^[A-Za-z0-9_-]+$/;

const assertRowId = (id: string): string => {
	if (!ROW_ID_PATTERN.test(id)) {
		throw new Error("Invalid cipher context: a row id must be a lowercase UUID v4.");
	}

	return (id);
};
const assertPageIndex = (pageIndex: number): string => {
	if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) {
		throw new Error("Invalid cipher context: a page index must be a non-negative safe integer.");
	}

	return (String(pageIndex));
};
const assertLocale = (locale: string): string => {
	if (!LOCALE_PATTERN.test(locale)) {
		throw new Error("Invalid cipher context: invalid locale.");
	}

	return (locale);
};

const rowContext = (table: string, column: string, id: string): CipherContext => ({
	column,
	rowKey: [assertRowId(id)],
	table,
});
const occurrenceContext = (column: string, termId: string, pdfFileId: string, pageIndex: number): CipherContext => ({
	column,
	rowKey: [assertRowId(termId), assertRowId(pdfFileId), assertPageIndex(pageIndex)],
	table: "VocabularyOccurrence",
});

/** Builders of every location the browser encrypts; they throw on an invalid component (never encrypt under an ambiguous AAD) */
export const CIPHER_CONTEXTS = {
	colorPanelName: (panelId: string) => rowContext("ColorPanel", "name", panelId),
	colorSwatchName: (swatchId: string) => rowContext("ColorSwatch", "name", swatchId),
	fileActions: (fileId: string) => rowContext("PdfFile", "actions", fileId),
	fileContent: (fileId: string) => rowContext("PdfFile", "pdf", fileId),
	fileName: (fileId: string) => rowContext("PdfFile", "name", fileId),
	filePath: (fileId: string) => rowContext("PdfFile", "filePath", fileId),
	/** Occurrences are keyed by their natural unique key (termId, pdfFileId, pageIndex), not their hidden id */
	occurrenceFilePath: (termId: string, pdfFileId: string, pageIndex: number) => occurrenceContext("filePath", termId, pdfFileId, pageIndex),
	occurrenceText: (termId: string, pdfFileId: string, pageIndex: number) => occurrenceContext("text", termId, pdfFileId, pageIndex),
	preparationTitle: (preparationId: string) => rowContext("Preparation", "title", preparationId),
	translation: (termId: string, locale: string): CipherContext => ({
		...rowContext("VocabularyTerm", "translations", termId),
		locale: assertLocale(locale),
	}),
	workspaceName: (workspaceId: string) => rowContext("Workspace", "name", workspaceId),
};

/** AAD string of a context (checked again here, so a hand-built context can't produce an ambiguous AAD) */
export const getCipherContextKey = (context: CipherContext): string => {
	if (!NAME_PATTERN.test(context.table) || !NAME_PATTERN.test(context.column)) {
		throw new Error("Invalid cipher context: invalid table or column.");
	}
	if (context.rowKey.length === 0 || context.rowKey.some((component) => !ROW_KEY_COMPONENT_PATTERN.test(component))) {
		throw new Error("Invalid cipher context: invalid row key.");
	}

	const components = [AAD_PREFIX, context.table, ...context.rowKey, context.column];
	if (context.locale !== undefined) {
		components.push(assertLocale(context.locale));
	}

	return (components.join(":"));
};
/** AES-GCM associated data of a context */
export const buildAad = (context: CipherContext): Uint8Array<ArrayBuffer> => encoder.encode(getCipherContextKey(context));
