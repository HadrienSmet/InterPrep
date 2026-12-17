import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { retryAsync } from "src/common";

import { PrismaService } from "../prisma";

import { EncryptedStringSwapDto, MigrateEncryptedFieldsDto, TranslationsSwapDto } from "./dto";
import { isEncryptedField } from "./encrypted-field";

export type EncryptionMigrationResult = {
	/** Rows rewritten with the encrypted value */
	readonly updated: number;
	/** Rows left untouched: value changed since it was read (other tab, edit, already migrated) or not owned */
	readonly skipped: number;
};

/** Throws 400 unless the swap replaces a legacy plaintext value by an envelope */
const assertStringSwap = (swap: EncryptedStringSwapDto, label: string) => {
	if (isEncryptedField(swap.from)) {
		throw new BadRequestException(`${label}: "from" must be a legacy plaintext value`);
	}
	if (!isEncryptedField(swap.to)) {
		throw new BadRequestException(`${label}: "to" must be an encrypted value`);
	}
};
/**
 * Throws 400 unless `to` has exactly the keys of `from` and every value is either unchanged or a non-empty legacy
 * plaintext value replaced by an envelope (so the migration can never drop a locale or decrypt / overwrite content).
 */
const assertTranslationsSwap = (swap: TranslationsSwapDto, label: string) => {
	const fromKeys = Object.keys(swap.from).sort();
	const toKeys = Object.keys(swap.to).sort();

	if (fromKeys.length === 0 || fromKeys.join("\u0000") !== toKeys.join("\u0000")) {
		throw new BadRequestException(`${label}: translations keys must not change`);
	}

	let hasChange = false;
	for (const key of fromKeys) {
		const from = swap.from[key];
		const to = swap.to[key];

		if (typeof from !== "string" || typeof to !== "string") {
			throw new BadRequestException(`${label}: translations values must be strings`);
		}
		if (from === to) continue;
		if (from === "" || isEncryptedField(from) || !isEncryptedField(to)) {
			throw new BadRequestException(`${label}: translation "${key}" must go from plaintext to an encrypted value`);
		}
		hasChange = true;
	}

	if (!hasChange) {
		throw new BadRequestException(`${label}: nothing to migrate`);
	}
};

/**
 * Rewrites legacy plaintext fields with values encrypted in the browser. Every write is a compare-and-swap
 * (`updateMany` filtered on the expected old value AND on ownership), so it is idempotent, safe to replay and safe
 * when two tabs migrate at the same time or the user edits the value meanwhile: a row whose value changed since it
 * was read is simply skipped (the client reads it again on its next run).
 */
@Injectable()
export class EncryptionMigrationService {
	constructor(private readonly prisma: PrismaService) {}

	async migrate(userId: string, dto: MigrateEncryptedFieldsDto): Promise<EncryptionMigrationResult> {
		const workspaces = dto.workspaces ?? [];
		const preparations = dto.preparations ?? [];
		const pdfFiles = dto.pdfFiles ?? [];
		const occurrences = dto.occurrences ?? [];
		const terms = dto.terms ?? [];
		const colorPanels = dto.colorPanels ?? [];
		const colorSwatches = dto.colorSwatches ?? [];

		// Validate the whole batch before writing anything
		workspaces.forEach((item) => assertStringSwap(item.name, `workspace ${item.id}`));
		preparations.forEach((item) => assertStringSwap(item.title, `preparation ${item.id}`));
		pdfFiles.forEach((item) => {
			if (!item.name && !item.filePath) {
				throw new BadRequestException(`pdfFile ${item.id}: nothing to migrate`);
			}
			if (item.name) assertStringSwap(item.name, `pdfFile ${item.id} name`);
			if (item.filePath) assertStringSwap(item.filePath, `pdfFile ${item.id} filePath`);
		});
		occurrences.forEach((item) => assertStringSwap(item.filePath, `occurrence ${item.pdfFileId}/${item.pageIndex}/${item.termId}`));
		terms.forEach((item) => assertTranslationsSwap(item.translations, `term ${item.id}`));
		colorPanels.forEach((item) => assertStringSwap(item.name, `colorPanel ${item.id}`));
		colorSwatches.forEach((item) => assertStringSwap(item.name, `colorSwatch ${item.id}`));

		const counts = { updated: 0, skipped: 0 };
		const run = async (write: () => Promise<Prisma.BatchPayload>) => {
			const { count } = await retryAsync(write);
			if (count > 0) {
				counts.updated += 1;
			} else {
				counts.skipped += 1;
			}
		};

		for (const { id, name } of workspaces) {
			await run(() => this.prisma.workspace.updateMany({
				where: { id, name: name.from, userId },
				data: { name: name.to },
			}));
		}
		for (const { id, title } of preparations) {
			await run(() => this.prisma.preparation.updateMany({
				where: { id, title: title.from, workspace: { userId } },
				data: { title: title.to },
			}));
		}
		for (const { id, name, filePath } of pdfFiles) {
			// Each column is swapped on its own: one of them may already have been migrated by another tab
			if (name) {
				await run(() => this.prisma.pdfFile.updateMany({
					where: { id, name: name.from, preparation: { workspace: { userId } } },
					data: { name: name.to },
				}));
			}
			if (filePath) {
				await run(() => this.prisma.pdfFile.updateMany({
					where: { id, filePath: filePath.from, preparation: { workspace: { userId } } },
					data: { filePath: filePath.to },
				}));
			}
		}
		for (const { filePath, pageIndex, pdfFileId, termId } of occurrences) {
			await run(() => this.prisma.vocabularyOccurrence.updateMany({
				where: {
					filePath: filePath.from,
					pageIndex,
					pdfFile: { preparation: { workspace: { userId } } },
					pdfFileId,
					termId,
				},
				data: { filePath: filePath.to },
			}));
		}
		for (const { id, translations } of terms) {
			await run(() => this.prisma.vocabularyTerm.updateMany({
				where: {
					id,
					// jsonb equality: the whole map must still be the one the client read
					translations: { equals: translations.from },
					workspaces: { some: { workspace: { userId } } },
				},
				data: { translations: translations.to },
			}));
		}

		for (const { id, name } of colorPanels) {
			await run(() => this.prisma.colorPanel.updateMany({
				where: { id, name: name.from, userId },
				data: { name: name.to },
			}));
		}
		for (const { id, name } of colorSwatches) {
			await run(() => this.prisma.colorSwatch.updateMany({
				where: { id, name: name.from, panel: { userId } },
				data: { name: name.to },
			}));
		}

		return (counts);
	}
}
