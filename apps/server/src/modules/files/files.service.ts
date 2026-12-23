import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "crypto";
import Redis from "ioredis";

import { PdfFileApi } from "@repo/types";

import { gunzipBufferCapped, ID_CONFLICT_ERROR, isEncryptedEnvelope, isUniqueViolation } from "src/common";

import { PrismaService } from "../prisma";
import { PresignService } from "../storage/presign.service";

import { CreatePdfFileDto, PatchPdfFileDto, PatchPdfFilesDto, UploadChunkDto } from "./dto";

// Decompressed annotations above this size are refused (gzip bomb protection)
const MAX_ACTIONS_BYTES = 50 * 1024 * 1024;

const INVALID_ACTIONS_ERROR = "invalid_actions";

/** Annotations must decompress to one non-empty `enc:v2:` envelope; never logged (ciphertext or plaintext) */
const isValidActionsPayload = (gzipped: Buffer): boolean => {
	try {
		return isEncryptedEnvelope(gunzipBufferCapped(gzipped, MAX_ACTIONS_BYTES));
	} catch {
		return false;
	}
};

@Injectable()
export class FilesService {
	constructor(
		private readonly prisma: PrismaService,
		@Inject("REDIS") private readonly redis: Redis,
		private readonly presign: PresignService,
	) {}

	/** Throws 404 when the preparation does not exist or its workspace is not owned by the user */
	async assertPreparation(userId: string, preparationId: string) {
		const preparation = await this.prisma.preparation.findFirst({
			where: { id: preparationId, workspace: { userId } },
			select: { id: true },
		});
		if (!preparation) {
			throw new NotFoundException(`Folder ${preparationId} not found`);
		}
	}
	/** Throws 404 unless every given file belongs to the preparation */
	private async assertFiles(preparationId: string, fileIds: Array<string>) {
		const uniqueIds = [...new Set(fileIds)];
		const count = await this.prisma.pdfFile.count({
			where: { id: { in: uniqueIds }, preparationId },
		});
		if (count !== uniqueIds.length) {
			throw new NotFoundException("PdfFile not found");
		}
	}
	async create(userId: string, preparationId: string, dto: CreatePdfFileDto) {
		if (!dto.name || !dto.s3Key) {
			throw new BadRequestException("Missing required fields");
		}

		await this.assertPreparation(userId, preparationId);
		try {
			const pdfFile = await this.prisma.pdfFile.create({
				data: {
					actions: "",
					filePath: dto.filePath,
					id: dto.id,
					language: dto.language,
					name: dto.name,
					preparationId,
					s3Key: dto.s3Key,
				},
			});

			return pdfFile;
		} catch (error) {
			if (!isUniqueViolation(error)) {
				throw error;
			}
			// Retry of a create whose response was lost: the row is already in this (owned) preparation
			const existing = await this.prisma.pdfFile.findFirst({ where: { id: dto.id, preparationId } });
			if (!existing) {
				throw new ConflictException(ID_CONFLICT_ERROR);
			}

			return existing;
		}
	}

	async getActions(userId: string, preparationId: string, fileId: string) {
		await this.assertPreparation(userId, preparationId);

		const file = await this.prisma.pdfFile.findUnique({
			where: { id: fileId },
			select: { id: true, preparationId: true, actions: true },
		});

		if (!file || file.preparationId !== preparationId) {
			throw new NotFoundException("PdfFile not found");
		}

		return { fileId: file.id, actions: file.actions };
	}
	async getAll(userId: string, preparationId: string) {
		await this.assertPreparation(userId, preparationId);

		const pdfFiles = await this.prisma.pdfFile.findMany({
			where: { preparationId },
			orderBy: { filePath: "asc" },
			select: {
				createdAt: true,
				filePath: true,
				id: true,
				language: true,
				name: true,
				preparationId: true,
				s3Key: true,
				updatedAt: true,
			},
		});

		return pdfFiles;
	}

	/**
	 * Deletes a file of the preparation: the row (its vocabulary occurrences cascade, the terms left without occurrence
	 * in the preparation are detached from it) then, best effort, its S3 object.
	 * A failed S3 deletion is logged and leaves an orphan object, it never fails the request.
	 */
	async remove(userId: string, preparationId: string, fileId: string) {
		await this.assertPreparation(userId, preparationId);

		const file = await this.prisma.pdfFile.findFirst({
			where: { id: fileId, preparationId },
			select: { id: true, s3Key: true },
		});
		if (!file) {
			throw new NotFoundException("PdfFile not found");
		}

		await this.prisma.$transaction(async (tx) => {
			const occurrences = await tx.vocabularyOccurrence.findMany({
				where: { pdfFileId: file.id },
				select: { termId: true },
			});
			// Occurrences cascade with the file
			await tx.pdfFile.delete({ where: { id: file.id } });

			// Terms extracted only from this file leave the preparation (they stay in the workspace dictionary)
			const termIds = [...new Set(occurrences.map(({ termId }) => termId))];
			if (termIds.length > 0) {
				await tx.preparationVocabularyTerm.deleteMany({
					where: {
						preparationId,
						termId: { in: termIds },
						term: { occurrences: { none: { pdfFile: { preparationId } } } },
					},
				});
			}
		});

		// Another row may point to the same object (s3Key is client-provided): keep it then
		const remainingReferences = await this.prisma.pdfFile.count({ where: { s3Key: file.s3Key } });
		if (remainingReferences === 0) {
			await this.presign.deleteObjects([file.s3Key], userId);
		}

		return ({ id: file.id });
	}

	async patch(userId: string, preparationId: string, { files }: PatchPdfFilesDto) {
		const output: Array<PdfFileApi> = [];
		await this.assertPreparation(userId, preparationId);
		await this.assertFiles(preparationId, files.map(({ id }) => id));
		for (const { id, ...data } of files) {
			const patched = await this.prisma.pdfFile.update({
				where: { id },
				data,
			});

			output.push(patched);
		}

		return output;
	}
	async patchOne(userId: string, preparationId: string, fileId: string, dto: PatchPdfFileDto) {
		await this.assertPreparation(userId, preparationId);
		await this.assertFiles(preparationId, [fileId]);

		const updated = await this.prisma.pdfFile.update({
			where: { id: fileId },
			data: dto,
		});

		return updated;
	}
	/**
	 * Receives one chunk of a file's actions (encrypted JSON, gzipped, base64) and reassembles them in Redis.
	 * Chunks exist because the JSON body limit is 100 kB (client: utils/services/prepareCompressedChunks.ts).
	 * When every chunk is received: concat in index order, verify the sha256 checksum, check that the gzip
	 * decompresses (size-capped) to an `enc:v2:` envelope, store base64(gzip bytes) in PdfFile.actions
	 * and return { completed: true }. See docs/architecture.md#4-saving-a-preparation.
	 */
	async receiveChunk(userId: string, preparationId: string, fileId: string, dto: UploadChunkDto) {
		await this.assertPreparation(userId, preparationId);
		await this.assertFiles(preparationId, [fileId]);

		const { uploadId, index, total, chunkB64, checksum } = dto;
		if (!Number.isInteger(index) || index < 0 || index >= total) {
			throw new BadRequestException("Chunk index out of range");
		}

		const metaKey = `upload:${uploadId}`;
		const chunksKey = `upload:${uploadId}:chunks`;

		const exists = await this.redis.exists(metaKey);

		if (!exists) {
			await this.redis.hmset(metaKey, {
				preparationId,
				fileId,
				total,
				checksum,
				receivedCount: 0,
				createdAt: Date.now(),
			});

			await this.redis.expire(metaKey, 900); // 15min
		}

		const meta = await this.redis.hgetall(metaKey);
		if (meta.fileId !== fileId || meta.preparationId !== preparationId) {
			throw new ConflictException("Upload mismatch");
		}
		if (Number(meta.total) !== total) {
			throw new BadRequestException("Chunk total does not match the upload");
		}

		const already = await this.redis.hexists(chunksKey, index.toString());
		if (!already) {
			await this.redis.hset(chunksKey, index.toString(), chunkB64);
			await this.redis.hincrby(metaKey, "receivedCount", 1);
			// EXPIRE is a no-op on a missing key, so the chunks hash TTL is set once it exists;
			// both keys are refreshed together so they always expire at the same time
			await this.redis.expire(metaKey, 900);
			await this.redis.expire(chunksKey, 900);
		}

		const receivedCount = Number(await this.redis.hget(metaKey, "receivedCount"));
		if (receivedCount === Number(meta.total)) {
			const chunkMap = await this.redis.hgetall(chunksKey);

			const ordered = Object.entries(chunkMap)
				.sort(([a], [b]) => Number(a) - Number(b))
				.map(([_, value]) => Buffer.from(value, "base64"));

			const fullBuffer = Buffer.concat(ordered);
			const hash = createHash("sha256").update(fullBuffer).digest("base64");

			if (hash !== meta.checksum) {
				await this.redis.del(metaKey, chunksKey);
				throw new BadRequestException("Checksum mismatch");
			}
			if (!isValidActionsPayload(fullBuffer)) {
				await this.redis.del(metaKey, chunksKey);
				throw new BadRequestException(INVALID_ACTIONS_ERROR);
			}

			await this.prisma.pdfFile.update({
				where: { id: fileId },
				data: {
					actions: fullBuffer.toString("base64"),
				},
			});

			await this.redis.del(metaKey, chunksKey);

			return { completed: true };
		}

		return { received: receivedCount, total };
	}
}
