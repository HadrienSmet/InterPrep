// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SavedVocabularyTerm } from "@repo/types";

import { importTestKey, OTHER_RAW_KEY_HEX } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";
import { decryptField, encryptField, encryptString, isEncryptedField } from "@/utils";

import { MigrationBatch, MigrationSource } from "../types";

import {
	EncryptionKeyMismatchError,
	packMigrationBatches,
	runEncryptedFieldsMigration,
	runEncryptedFieldsMigrationExclusively,
} from "./migration";

type StoredOccurrence = SavedVocabularyTerm["occurrence"];
type Store = {
	files: Array<{ id: string; preparationId: string; name: string; filePath: string; }>;
	preparations: Array<{ id: string; workspaceId: string; title: string; }>;
	terms: Array<{ id: string; workspaceId: string; translations: Record<string, string>; occurrences: Array<StoredOccurrence>; }>;
	workspaces: Array<{ id: string; name: string; }>;
};

const ok = <T>(data: T) => ({ success: true as const, data });
const ko = (message: string) => ({ success: false as const, message });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const sameRecord = (first: Record<string, string>, second: Record<string, string>) => (
	JSON.stringify(Object.entries(first).sort()) === JSON.stringify(Object.entries(second).sort())
);

/**
 * In-memory API with the same compare-and-swap semantics as EncryptionMigrationService: a value is written only if the
 * stored value still equals `from`. Every call yields to the event loop so concurrent runs interleave.
 */
const createFakeApi = (store: Store) => {
	const submitted: Array<MigrationBatch> = [];
	const source: MigrationSource = {
		listFiles: async (preparationId) => {
			await tick();
			return (ok(store.files.filter((file) => file.preparationId === preparationId).map(({ id, name, filePath }) => ({ id, name, filePath }))));
		},
		listPreparations: async (workspaceId) => {
			await tick();
			return (ok(store.preparations.filter((prep) => prep.workspaceId === workspaceId).map(({ id, title }) => ({ id, title }))));
		},
		listWorkspaceTerms: async (workspaceId) => {
			await tick();
			return (ok(store.terms.filter((term) => term.workspaceId === workspaceId).map((term) => ({
				...makeVocabularyTerm(),
				id: term.id,
				occurrence: { ...term.occurrences[0] },
				occurrences: term.occurrences.map((occurrence) => ({ ...occurrence })),
				translations: { ...term.translations },
			}))));
		},
		listWorkspaces: async () => {
			await tick();
			return (ok(store.workspaces.map((workspace) => ({ ...workspace }))));
		},
		submitBatch: async (batch) => {
			await tick();
			submitted.push(batch);
			let updated = 0;
			let skipped = 0;
			const swap = (matches: boolean, write: () => void) => {
				if (matches) {
					write();
					updated += 1;
				} else {
					skipped += 1;
				}
			};

			for (const item of batch.workspaces ?? []) {
				const row = store.workspaces.find((workspace) => workspace.id === item.id);
				swap(row?.name === item.name.from, () => { row!.name = item.name.to; });
			}
			for (const item of batch.preparations ?? []) {
				const row = store.preparations.find((prep) => prep.id === item.id);
				swap(row?.title === item.title.from, () => { row!.title = item.title.to; });
			}
			for (const item of batch.pdfFiles ?? []) {
				const row = store.files.find((file) => file.id === item.id);
				if (item.name) swap(row?.name === item.name.from, () => { row!.name = item.name!.to; });
				if (item.filePath) swap(row?.filePath === item.filePath.from, () => { row!.filePath = item.filePath!.to; });
			}
			for (const item of batch.occurrences ?? []) {
				const row = store.terms.find((term) => term.id === item.termId)?.occurrences
					.find((occurrence) => occurrence.pdfFileId === item.pdfFileId && occurrence.pageIndex === item.pageIndex);
				swap(row?.filePath === item.filePath.from, () => {
					store.terms.find((term) => term.id === item.termId)!.occurrences = store.terms.find((term) => term.id === item.termId)!.occurrences
						.map((occurrence) => (occurrence === row ? { ...occurrence, filePath: item.filePath.to } : occurrence));
				});
			}
			for (const item of batch.terms ?? []) {
				const row = store.terms.find((term) => term.id === item.id);
				swap(!!row && sameRecord(row.translations, item.translations.from), () => { row!.translations = item.translations.to; });
			}

			return (ok({ updated, skipped }));
		},
	};

	return ({ source, submitted });
};

const PLAINTEXT = {
	workspace: "Interprètes UE",
	preparation: "Sommet climat",
	fileName: "discours.pdf",
	filePath: "/Conférence/Jour 1",
	occurrencePath: "/Conférence/Jour 1/discours.pdf",
	translations: { en: "climate change", fr: "changement climatique", de: "" },
};

const makeLegacyStore = async (key: CryptoKey): Promise<Store> => ({
	files: [
		{ id: "file-1", preparationId: "prep-1", name: PLAINTEXT.fileName, filePath: PLAINTEXT.filePath },
		{ id: "file-2", preparationId: "prep-1", name: "annexe.pdf", filePath: "" },
	],
	preparations: [{ id: "prep-1", workspaceId: "ws-1", title: PLAINTEXT.preparation }],
	terms: [{
		id: "term-1",
		workspaceId: "ws-1",
		translations: { ...PLAINTEXT.translations },
		occurrences: [
			{ filePath: PLAINTEXT.occurrencePath, language: "en", pageIndex: 0, pdfFileId: "file-1", text: JSON.stringify(await encryptString(key, "climate change")) },
			{ filePath: PLAINTEXT.occurrencePath, language: "en", pageIndex: 3, pdfFileId: "file-1", text: JSON.stringify(await encryptString(key, "climate change")) },
		],
	}],
	workspaces: [{ id: "ws-1", name: PLAINTEXT.workspace }],
});

/** Decrypts every field of the store: what the user would see after the migration */
const readStore = async (key: CryptoKey, store: Store) => ({
	fileNames: await Promise.all(store.files.map((file) => decryptField(key, file.name))),
	filePaths: await Promise.all(store.files.map((file) => decryptField(key, file.filePath))),
	occurrencePaths: await Promise.all(store.terms[0].occurrences.map((occurrence) => decryptField(key, occurrence.filePath))),
	preparation: await decryptField(key, store.preparations[0].title),
	translations: Object.fromEntries(await Promise.all(Object.entries(store.terms[0].translations).map(async ([locale, value]) => [locale, await decryptField(key, value)]))),
	workspace: await decryptField(key, store.workspaces[0].name),
});
const EXPECTED_VIEW = {
	fileNames: [PLAINTEXT.fileName, "annexe.pdf"],
	filePaths: [PLAINTEXT.filePath, ""],
	occurrencePaths: [PLAINTEXT.occurrencePath, PLAINTEXT.occurrencePath],
	preparation: PLAINTEXT.preparation,
	translations: PLAINTEXT.translations,
	workspace: PLAINTEXT.workspace,
};
/** workspace + preparation + 3 file columns (file-2 has an empty path) + 2 occurrences + 1 term */
const LEGACY_FIELDS_COUNT = 8;

const expectNothingInClear = (store: Store) => {
	const serialised = JSON.stringify(store);
	for (const value of [PLAINTEXT.workspace, PLAINTEXT.preparation, PLAINTEXT.fileName, "Conférence", "climate", "annexe"]) {
		expect(serialised).not.toContain(value);
	}
};

describe("runEncryptedFieldsMigration — colour panel names (S7)", () => {
	it("encrypts legacy panel and swatch names (compare-and-swap on the plaintext read), colour values untouched", async () => {
		const key = await importTestKey();
		const store = await makeLegacyStore(key);
		const panel = { id: "panel-1", name: "Default", colors: [{ id: "swatch-1", name: "Countries", value: "rgb(1,2,3)" }, { id: "swatch-2", name: await encryptField(key, "Done"), value: "rgb(4,5,6)" }] };
		const { source, submitted } = createFakeApi(store);
		const sourceWithPanels = {
			...source,
			listColorPanels: async () => ok([panel]),
			submitBatch: async (batch: MigrationBatch) => {
				for (const item of batch.colorPanels ?? []) {
					if (panel.name === item.name.from) panel.name = item.name.to;
				}
				for (const item of batch.colorSwatches ?? []) {
					const swatch = panel.colors.find((color) => color.id === item.id);
					if (swatch?.name === item.name.from) swatch.name = item.name.to;
				}
				return (source.submitBatch(batch));
			},
		};

		const report = await runEncryptedFieldsMigration({ source: sourceWithPanels, userKey: key });

		expect(report.total).toBe(LEGACY_FIELDS_COUNT + 2);
		expect(isEncryptedField(panel.name)).toBe(true);
		expect(await decryptField(key, panel.name)).toBe("Default");
		expect(await decryptField(key, panel.colors[0].name)).toBe("Countries");
		expect(panel.colors.map(({ value }) => value)).toEqual(["rgb(1,2,3)", "rgb(4,5,6)"]);
		const sentSwatches = submitted.flatMap((batch) => batch.colorSwatches ?? []);
		expect(sentSwatches).toEqual([{ id: "swatch-1", name: { from: "Countries", to: panel.colors[0].name } }]);
	});

	it("marks the run incomplete when the panels cannot be listed", async () => {
		const key = await importTestKey();
		const { source } = createFakeApi(await makeLegacyStore(key));

		const report = await runEncryptedFieldsMigration({ source: { ...source, listColorPanels: async () => ko("boom") }, userKey: key });

		expect(report.isIncomplete).toBe(true);
	});
});

describe("runEncryptedFieldsMigration", () => {
	let key: CryptoKey;
	let store: Store;

	beforeEach(async () => {
		key = await importTestKey();
		store = await makeLegacyStore(key);
	});

	it("encrypts every legacy field without changing what the user reads", async () => {
		const { source } = createFakeApi(store);

		const report = await runEncryptedFieldsMigration({ source, userKey: key });

		expect(report).toEqual({ failed: 0, isIncomplete: false, skipped: 0, total: LEGACY_FIELDS_COUNT, updated: LEGACY_FIELDS_COUNT });
		expect(await readStore(key, store)).toEqual(EXPECTED_VIEW);
		expectNothingInClear(store);
		expect(store.files[1].filePath).toBe("");
		expect(store.terms[0].translations.de).toBe("");
	});

	it("is idempotent: a second run finds nothing left and sends nothing", async () => {
		const { source, submitted } = createFakeApi(store);
		await runEncryptedFieldsMigration({ source, userKey: key });
		const snapshot = JSON.stringify(store);
		submitted.length = 0;

		const report = await runEncryptedFieldsMigration({ source, userKey: key });

		expect(report.total).toBe(0);
		expect(submitted).toEqual([]);
		expect(JSON.stringify(store)).toBe(snapshot);
	});

	it("leaves already encrypted values untouched and only migrates the legacy values of a mixed map", async () => {
		const encryptedName = await encryptField(key, PLAINTEXT.workspace);
		const encryptedEn = await encryptField(key, "climate change");
		store.workspaces[0].name = encryptedName;
		store.terms[0].translations = { ...store.terms[0].translations, en: encryptedEn };
		const { source, submitted } = createFakeApi(store);

		await runEncryptedFieldsMigration({ source, userKey: key });

		expect(submitted.flatMap((batch) => batch.workspaces ?? [])).toEqual([]);
		expect(store.workspaces[0].name).toBe(encryptedName);
		expect(store.terms[0].translations.en).toBe(encryptedEn);
		expect(isEncryptedField(store.terms[0].translations.fr)).toBe(true);
		expect(await readStore(key, store)).toEqual(EXPECTED_VIEW);
	});

	it("never rewrites an undecryptable value (S8): it is kept byte for byte", async () => {
		const foreignEn = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "climate change");
		store.terms[0].translations = { ...store.terms[0].translations, en: foreignEn };
		const { source, submitted } = createFakeApi(store);

		// The key check may abort the run (the undecryptable value is sampled): nothing is written then either
		await runEncryptedFieldsMigration({ source, userKey: key }).catch(() => undefined);

		expect(store.terms[0].translations.en).toBe(foreignEn);
		expect(JSON.stringify(submitted)).not.toContain("Unreadable");
	});

	it("aborts before writing anything when the key cannot decrypt already encrypted data", async () => {
		const { source, submitted } = createFakeApi(store);

		await expect(runEncryptedFieldsMigration({ source, userKey: await importTestKey(OTHER_RAW_KEY_HEX) }))
			.rejects.toBeInstanceOf(EncryptionKeyMismatchError);
		expect(submitted).toEqual([]);
		expect(store).toEqual(await makeLegacyStoreLike(store));
	});

	it("keeps going after a failed batch, loses nothing, and the next run resumes", async () => {
		const { source } = createFakeApi(store);
		const submitBatch = source.submitBatch;
		let calls = 0;
		const flakySource: MigrationSource = {
			...source,
			submitBatch: async (batch) => {
				calls += 1;
				if (calls === 1) return (ko("Internal Server Error"));
				if (calls === 2) throw new Error("network down");
				return (submitBatch(batch));
			},
		};

		// Tiny batches: one entry per request
		const first = await runEncryptedFieldsMigration({ maxBatchBytes: 1, source: flakySource, userKey: key });

		expect(first.failed).toBe(2);
		expect(first.updated).toBe(LEGACY_FIELDS_COUNT - 2);
		expect(await readStore(key, store)).toEqual(EXPECTED_VIEW);

		const second = await runEncryptedFieldsMigration({ source, userKey: key });

		expect(second).toEqual({ failed: 0, isIncomplete: false, skipped: 0, total: 2, updated: 2 });
		expect(await readStore(key, store)).toEqual(EXPECTED_VIEW);
		expectNothingInClear(store);
	});

	it("is safe when two tabs run it at the same time: each value is written once, nothing is lost", async () => {
		const { source } = createFakeApi(store);

		const [first, second] = await Promise.all([
			runEncryptedFieldsMigration({ maxBatchBytes: 1, source, userKey: key }),
			runEncryptedFieldsMigration({ maxBatchBytes: 1, source, userKey: key }),
		]);

		expect(first.updated + second.updated).toBe(LEGACY_FIELDS_COUNT);
		expect(first.skipped + second.skipped).toBe(first.total + second.total - LEGACY_FIELDS_COUNT);
		expect(await readStore(key, store)).toEqual(EXPECTED_VIEW);
		expectNothingInClear(store);
	});

	it("never overwrites a value the user changed after it was read", async () => {
		const { source } = createFakeApi(store);
		const editedTitle = await encryptField(key, "Titre modifié");
		const racingSource: MigrationSource = {
			...source,
			submitBatch: async (batch) => {
				// The user renames the preparation (another tab, new client) between the read and the write
				store.preparations[0].title = editedTitle;
				return (source.submitBatch(batch));
			},
		};

		const report = await runEncryptedFieldsMigration({ source: racingSource, userKey: key });

		expect(report.skipped).toBe(1);
		expect(store.preparations[0].title).toBe(editedTitle);
	});

	it("migrates what it can list and reports the rest as incomplete", async () => {
		const { source } = createFakeApi(store);
		const report = await runEncryptedFieldsMigration({
			source: { ...source, listFiles: async () => ko("Service Unavailable") },
			userKey: key,
		});

		expect(report.isIncomplete).toBe(true);
		expect(report.updated).toBe(LEGACY_FIELDS_COUNT - 3);
		expect(store.files[0].name).toBe(PLAINTEXT.fileName);
	});

	it("throws (writes nothing) when the workspaces cannot be listed", async () => {
		const { source, submitted } = createFakeApi(store);

		await expect(runEncryptedFieldsMigration({ source: { ...source, listWorkspaces: async () => ko("down") }, userKey: key })).rejects.toThrow("down");
		expect(submitted).toEqual([]);
	});

	it("reports progress up to the total", async () => {
		const { source } = createFakeApi(store);
		const onProgress = vi.fn();

		await runEncryptedFieldsMigration({ maxBatchBytes: 1, onProgress, source, userKey: key });

		expect(onProgress).toHaveBeenNthCalledWith(1, { done: 0, total: LEGACY_FIELDS_COUNT });
		expect(onProgress).toHaveBeenLastCalledWith({ done: LEGACY_FIELDS_COUNT, total: LEGACY_FIELDS_COUNT });
	});

	it("sends only encrypted values, never the plaintext alone outside of the compare-and-swap `from`", async () => {
		const { source, submitted } = createFakeApi(store);

		await runEncryptedFieldsMigration({ source, userKey: key });

		const swaps = submitted.flatMap((batch) => [
			...(batch.workspaces ?? []).map((item) => item.name),
			...(batch.preparations ?? []).map((item) => item.title),
			...(batch.pdfFiles ?? []).flatMap((item) => [item.name, item.filePath].filter(Boolean)),
			...(batch.occurrences ?? []).map((item) => item.filePath),
		]);
		for (const swap of swaps) {
			expect(isEncryptedField(swap!.to)).toBe(true);
			expect(await decryptField(key, swap!.to)).toBe(swap!.from);
		}
	});
});

/** The store as it was before the run (the key-mismatch test must leave it strictly unchanged) */
const makeLegacyStoreLike = async (store: Store): Promise<Store> => ({
	...store,
	files: store.files.map((file) => ({ ...file, name: file.id === "file-1" ? PLAINTEXT.fileName : "annexe.pdf" })),
	preparations: [{ ...store.preparations[0], title: PLAINTEXT.preparation }],
	terms: [{ ...store.terms[0], translations: { ...PLAINTEXT.translations } }],
	workspaces: [{ id: "ws-1", name: PLAINTEXT.workspace }],
});

describe("packMigrationBatches", () => {
	const entry = (id: string) => ({ list: "workspaces" as const, value: { id, name: { from: "a", to: `enc:v1:${"A".repeat(40)}` } } });

	it("splits by size and by entries per list", () => {
		const entries = Array.from({ length: 5 }, (_, index) => entry(`ws-${index}`));

		expect(packMigrationBatches(entries, 1_000_000, 2).map(({ count }) => count)).toEqual([2, 2, 1]);
		expect(packMigrationBatches(entries, 1).map(({ count }) => count)).toEqual([1, 1, 1, 1, 1]);
		expect(packMigrationBatches(entries)[0].batch.workspaces).toHaveLength(5);
		expect(packMigrationBatches([])).toEqual([]);
	});
});

describe("runEncryptedFieldsMigrationExclusively", () => {
	it("does nothing when another tab holds the migration lock", async () => {
		const key = await importTestKey();
		const { source, submitted } = createFakeApi(await makeLegacyStore(key));
		const listWorkspaces = vi.spyOn(source, "listWorkspaces");
		vi.stubGlobal("navigator", {
			locks: { request: async (_name: string, _options: unknown, callback: (lock: null) => Promise<unknown>) => callback(null) },
		});

		await expect(runEncryptedFieldsMigrationExclusively({ source, userKey: key })).resolves.toBeNull();
		expect(listWorkspaces).not.toHaveBeenCalled();
		expect(submitted).toEqual([]);
	});

	it("runs when the lock is granted", async () => {
		const key = await importTestKey();
		const { source } = createFakeApi(await makeLegacyStore(key));
		vi.stubGlobal("navigator", {
			locks: { request: async (_name: string, _options: unknown, callback: (lock: object) => Promise<unknown>) => callback({}) },
		});

		await expect(runEncryptedFieldsMigrationExclusively({ source, userKey: key })).resolves.toMatchObject({ updated: LEGACY_FIELDS_COUNT });
	});
});
