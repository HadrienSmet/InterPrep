import { SavedVocabularyTerm } from "@repo/types";

import {
	decryptField,
	decryptString,
	encryptField,
	EncryptedResource,
	isEncryptedField,
	isLegacyPlaintextField,
	safeJsonParse,
} from "@/utils";

import {
	EncryptedStringSwap,
	MigrationBatch,
	MigrationProgress,
	MigrationReport,
	MigrationSource,
	TranslationsSwap,
} from "../types";

/** Stays well under the API's 100 kB JSON body limit */
export const MAX_BATCH_BYTES = 60_000;
/** Server limit per list (MAX_MIGRATION_ITEMS) */
export const MAX_BATCH_ENTRIES = 200;

export class EncryptionKeyMismatchError extends Error {
	constructor() {
		super("The current key cannot decrypt already encrypted data: migration aborted, nothing was written");
		this.name = "EncryptionKeyMismatchError";
	}
}

type WorkspaceEntry = {
	readonly list: "workspaces";
	readonly value: { readonly id: string; readonly name: EncryptedStringSwap; };
};
type PreparationEntry = {
	readonly list: "preparations";
	readonly value: { readonly id: string; readonly title: EncryptedStringSwap; };
};
type PdfFileEntry = {
	readonly list: "pdfFiles";
	readonly value: { readonly filePath?: EncryptedStringSwap; readonly id: string; readonly name?: EncryptedStringSwap; };
};
type OccurrenceEntry = {
	readonly list: "occurrences";
	readonly value: { readonly filePath: EncryptedStringSwap; readonly pageIndex: number; readonly pdfFileId: string; readonly termId: string; };
};
type TermEntry = {
	readonly list: "terms";
	readonly value: { readonly id: string; readonly translations: TranslationsSwap; };
};
type ColorPanelEntry = {
	readonly list: "colorPanels";
	readonly value: { readonly id: string; readonly name: EncryptedStringSwap; };
};
type ColorSwatchEntry = {
	readonly list: "colorSwatches";
	readonly value: { readonly id: string; readonly name: EncryptedStringSwap; };
};
/** One compare-and-swap of one column of one row */
type MigrationEntry = WorkspaceEntry | PreparationEntry | PdfFileEntry | OccurrenceEntry | TermEntry | ColorPanelEntry | ColorSwatchEntry;

/** A legacy value found while reading, before it is encrypted */
type LegacyField =
	| { readonly kind: "workspaceName"; readonly id: string; readonly from: string; }
	| { readonly kind: "preparationTitle"; readonly id: string; readonly from: string; }
	| { readonly kind: "fileName"; readonly id: string; readonly from: string; }
	| { readonly kind: "filePath"; readonly id: string; readonly from: string; }
	| { readonly kind: "occurrenceFilePath"; readonly pageIndex: number; readonly pdfFileId: string; readonly termId: string; readonly from: string; }
	| { readonly kind: "translations"; readonly id: string; readonly from: Record<string, string>; }
	| { readonly kind: "colorPanelName"; readonly id: string; readonly from: string; }
	| { readonly kind: "colorSwatchName"; readonly id: string; readonly from: string; };

/** Already encrypted values, used to check the key before writing anything */
type EncryptedSample =
	| { readonly kind: "field"; readonly value: string; }
	| { readonly kind: "occurrenceText"; readonly value: string; };

type CollectedData = {
	readonly fields: Array<LegacyField>;
	readonly isIncomplete: boolean;
	readonly samples: Array<EncryptedSample>;
};

const MAX_SAMPLES = 3;

const isPlainStringRecord = (value: unknown): value is Record<string, string> => (
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	Object.values(value).every((item) => typeof item === "string")
);

/** Lists every field of the user that is still in clear (through the existing GET routes) */
export const collectLegacyFields = async (source: MigrationSource): Promise<CollectedData> => {
	const fields: Array<LegacyField> = [];
	const samples: Array<EncryptedSample> = [];
	let isIncomplete = false;

	const inspectString = (value: string, onLegacy: () => void) => {
		if (isLegacyPlaintextField(value)) {
			onLegacy();
		} else if (isEncryptedField(value) && samples.length < MAX_SAMPLES) {
			samples.push({ kind: "field", value });
		}
	};

	const workspacesResponse = await source.listWorkspaces();
	if (!workspacesResponse.success) {
		throw new Error(`Workspaces could not be listed: ${workspacesResponse.message}`);
	}

	const seenTermIds = new Set<string>();
	const seenOccurrences = new Set<string>();

	for (const workspace of workspacesResponse.data) {
		inspectString(workspace.name, () => fields.push({ kind: "workspaceName", id: workspace.id, from: workspace.name }));

		const preparationsResponse = await source.listPreparations(workspace.id);
		if (preparationsResponse.success) {
			for (const preparation of preparationsResponse.data) {
				inspectString(preparation.title, () => fields.push({ kind: "preparationTitle", id: preparation.id, from: preparation.title }));

				const filesResponse = await source.listFiles(preparation.id);
				if (!filesResponse.success) {
					isIncomplete = true;
					continue;
				}
				for (const file of filesResponse.data) {
					inspectString(file.name, () => fields.push({ kind: "fileName", id: file.id, from: file.name }));
					inspectString(file.filePath, () => fields.push({ kind: "filePath", id: file.id, from: file.filePath }));
				}
			}
		} else {
			isIncomplete = true;
		}

		const termsResponse = await source.listWorkspaceTerms(workspace.id);
		if (!termsResponse.success) {
			isIncomplete = true;
			continue;
		}
		for (const term of termsResponse.data) {
			collectTermFields(term, { fields, samples, seenOccurrences, seenTermIds, inspectString });
		}
	}

	if (source.listColorPanels) {
		const colorPanelsResponse = await source.listColorPanels();
		if (colorPanelsResponse.success) {
			for (const panel of colorPanelsResponse.data) {
				inspectString(panel.name, () => fields.push({ kind: "colorPanelName", id: panel.id, from: panel.name }));
				for (const color of panel.colors ?? []) {
					inspectString(color.name, () => fields.push({ kind: "colorSwatchName", id: color.id, from: color.name }));
				}
			}
		} else {
			isIncomplete = true;
		}
	}

	return ({ fields, isIncomplete, samples });
};

type CollectTermContext = {
	readonly fields: Array<LegacyField>;
	readonly inspectString: (value: string, onLegacy: () => void) => void;
	readonly samples: Array<EncryptedSample>;
	readonly seenOccurrences: Set<string>;
	readonly seenTermIds: Set<string>;
};
const collectTermFields = (term: SavedVocabularyTerm, context: CollectTermContext) => {
	if (context.seenTermIds.has(term.id)) return;
	context.seenTermIds.add(term.id);

	const translations: unknown = term.translations;
	// A map the server would refuse (non-string values) is left alone instead of blocking the whole batch
	if (isPlainStringRecord(translations) && Object.values(translations).some(isLegacyPlaintextField)) {
		context.fields.push({ kind: "translations", id: term.id, from: translations });
	} else if (isPlainStringRecord(translations)) {
		const encrypted = Object.values(translations).find(isEncryptedField);
		if (encrypted && context.samples.length < MAX_SAMPLES) {
			context.samples.push({ kind: "field", value: encrypted });
		}
	}

	const occurrences = term.occurrences ?? (term.occurrence ? [term.occurrence] : []);
	for (const occurrence of occurrences) {
		if (context.samples.length < MAX_SAMPLES && typeof occurrence.text === "string" && occurrence.text.startsWith("{")) {
			context.samples.push({ kind: "occurrenceText", value: occurrence.text });
		}

		const occurrenceKey = `${occurrence.pdfFileId}\u0000${occurrence.pageIndex}\u0000${term.id}`;
		if (context.seenOccurrences.has(occurrenceKey)) continue;
		context.seenOccurrences.add(occurrenceKey);

		context.inspectString(occurrence.filePath, () => context.fields.push({
			kind: "occurrenceFilePath",
			from: occurrence.filePath,
			pageIndex: occurrence.pageIndex,
			pdfFileId: occurrence.pdfFileId,
			termId: term.id,
		}));
	}
};

/** Throws EncryptionKeyMismatchError if the key cannot decrypt data that is already encrypted */
export const assertKeyMatchesExistingData = async (userKey: CryptoKey, samples: Array<EncryptedSample>) => {
	for (const sample of samples) {
		try {
			if (sample.kind === "field") {
				await decryptField(userKey, sample.value);
			} else {
				await decryptString(userKey, safeJsonParse<EncryptedResource>(sample.value));
			}
		} catch {
			throw new EncryptionKeyMismatchError();
		}
	}
};

/** Encrypts a value and checks it decrypts back to the exact same text before anything is sent */
const encryptAndVerify = async (userKey: CryptoKey, from: string): Promise<EncryptedStringSwap> => {
	const to = await encryptField(userKey, from);
	if (!isEncryptedField(to) || (await decryptField(userKey, to)) !== from) {
		throw new Error("Encrypted value does not decrypt back to the original value");
	}

	return ({ from, to });
};

export const buildMigrationEntry = async (userKey: CryptoKey, field: LegacyField): Promise<MigrationEntry> => {
	switch (field.kind) {
		case "workspaceName":
			return ({ list: "workspaces", value: { id: field.id, name: await encryptAndVerify(userKey, field.from) } });
		case "preparationTitle":
			return ({ list: "preparations", value: { id: field.id, title: await encryptAndVerify(userKey, field.from) } });
		case "fileName":
			return ({ list: "pdfFiles", value: { id: field.id, name: await encryptAndVerify(userKey, field.from) } });
		case "filePath":
			return ({ list: "pdfFiles", value: { id: field.id, filePath: await encryptAndVerify(userKey, field.from) } });
		case "occurrenceFilePath":
			return ({
				list: "occurrences",
				value: {
					filePath: await encryptAndVerify(userKey, field.from),
					pageIndex: field.pageIndex,
					pdfFileId: field.pdfFileId,
					termId: field.termId,
				},
			});
		case "colorPanelName":
			return ({ list: "colorPanels", value: { id: field.id, name: await encryptAndVerify(userKey, field.from) } });
		case "colorSwatchName":
			return ({ list: "colorSwatches", value: { id: field.id, name: await encryptAndVerify(userKey, field.from) } });
		case "translations": {
			const to: Record<string, string> = {};
			for (const [locale, value] of Object.entries(field.from)) {
				to[locale] = isLegacyPlaintextField(value) ? (await encryptAndVerify(userKey, value)).to : value;
			}

			return ({ list: "terms", value: { id: field.id, translations: { from: field.from, to } } });
		}
	}
};

const encoder = new TextEncoder();
const getByteLength = (value: unknown) => (encoder.encode(JSON.stringify(value)).length);

/** Groups entries into request bodies under the size and per-list limits (an oversized entry is sent alone) */
export const packMigrationBatches = (
	entries: Array<MigrationEntry>,
	maxBytes = MAX_BATCH_BYTES,
	maxEntries = MAX_BATCH_ENTRIES,
): Array<{ readonly batch: MigrationBatch; readonly count: number; }> => {
	const output: Array<{ batch: Record<string, Array<unknown>>; count: number; bytes: number; }> = [];
	let current = { batch: {} as Record<string, Array<unknown>>, count: 0, bytes: 2 };

	for (const entry of entries) {
		const entryBytes = getByteLength(entry.value) + entry.list.length + 6;
		const listSize = current.batch[entry.list]?.length ?? 0;

		if (current.count > 0 && (current.bytes + entryBytes > maxBytes || listSize >= maxEntries)) {
			output.push(current);
			current = { batch: {}, count: 0, bytes: 2 };
		}

		current.batch[entry.list] = [...(current.batch[entry.list] ?? []), entry.value];
		current.count += 1;
		current.bytes += entryBytes;
	}
	if (current.count > 0) {
		output.push(current);
	}

	return (output.map(({ batch, count }) => ({ batch: batch as MigrationBatch, count })));
};

type RunMigrationParams = {
	readonly maxBatchBytes?: number;
	readonly onProgress?: (progress: MigrationProgress) => void;
	readonly source: MigrationSource;
	readonly userKey: CryptoKey;
};
/**
 * Encrypts every user field still stored in clear (A11 migration). Stateless and idempotent: what is left in clear
 * is found again on the next run, so a failed or interrupted run simply resumes later.
 * Safety:
 *  - nothing is written if the key cannot decrypt data that is already encrypted (wrong key);
 *  - each value is encrypted then decrypted back and compared before being sent;
 *  - the server writes each value with a compare-and-swap on the plaintext that was read, so a value changed
 *    meanwhile (other tab running the migration, user edit) is never overwritten, and replays are no-ops;
 *  - a failed request only leaves its values in clear (counted in `failed`), the next batches are still sent.
 */
export const runEncryptedFieldsMigration = async ({
	maxBatchBytes = MAX_BATCH_BYTES,
	onProgress,
	source,
	userKey,
}: RunMigrationParams): Promise<MigrationReport> => {
	const { fields, isIncomplete, samples } = await collectLegacyFields(source);
	await assertKeyMatchesExistingData(userKey, samples);

	const total = fields.length;
	let failed = 0;
	let skipped = 0;
	let updated = 0;
	let done = 0;

	if (total === 0) {
		return ({ failed, isIncomplete, skipped, total, updated });
	}
	onProgress?.({ done, total });

	const entries: Array<MigrationEntry> = [];
	for (const field of fields) {
		try {
			entries.push(await buildMigrationEntry(userKey, field));
		} catch (error) {
			console.error("A field could not be encrypted for the migration.\nError: ", error);
			failed += 1;
			done += 1;
		}
	}

	for (const { batch, count } of packMigrationBatches(entries, maxBatchBytes)) {
		try {
			const response = await source.submitBatch(batch);
			if (response.success) {
				updated += response.data.updated;
				skipped += response.data.skipped;
			} else {
				console.error(`An encryption migration batch failed: ${response.message}`);
				failed += count;
			}
		} catch (error) {
			console.error("An encryption migration batch failed.\nError: ", error);
			failed += count;
		}

		done += count;
		onProgress?.({ done, total });
	}

	return ({ failed, isIncomplete, skipped, total, updated });
};

/** Name of the Web Lock that keeps several tabs of the same browser from running the migration at the same time */
export const MIGRATION_LOCK_NAME = "leonor-encrypted-fields-migration";

/**
 * Runs the migration unless another tab already holds the lock (returns null then). Without Web Locks support the
 * migration still runs: concurrent runs are safe thanks to the server-side compare-and-swap, only redundant.
 */
export const runEncryptedFieldsMigrationExclusively = async (params: RunMigrationParams): Promise<MigrationReport | null> => {
	const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
	if (!locks?.request) {
		return (runEncryptedFieldsMigration(params));
	}

	return (locks.request(MIGRATION_LOCK_NAME, { ifAvailable: true }, async (lock) => (
		lock ? runEncryptedFieldsMigration(params) : null
	)));
};
