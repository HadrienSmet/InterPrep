import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { gzipSync } from "zlib";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";
import { RedisFake } from "../../test-utils/redis.fake";

import { PresignService } from "../storage/presign.service";

import { UploadChunkDto } from "./dto";
import { FilesService } from "./files.service";

const USER_ID = "user-1";
const PREPARATION_ID = "prep-1";
const FILE_ID = "file-1";
const UPLOAD_ID = "upload-1";
const META_KEY = `upload:${UPLOAD_ID}`;
const CHUNKS_KEY = `upload:${UPLOAD_ID}:chunks`;
const NEW_FILE_ID = "3f2b8c1e-7a4d-4e6f-9b0a-1c2d3e4f5a6b";

/** A well-formed v2 envelope (iv 12 + tag 16 + ciphertext of `plaintextLength` bytes) */
const buildEnvelope = (plaintextLength: number): string => "enc:v2:" + randomBytes(28 + plaintextLength).toString("base64url");
/** What the web client uploads as actions: gzip of the `enc:v2:` envelope of the annotations */
const buildActionsPayload = (plaintextLength = 600): Buffer => gzipSync(Buffer.from(buildEnvelope(plaintextLength), "utf8"));
const uniqueViolation = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

type ChunkedPayload = {
    readonly checksum: string;
    readonly chunks: Array<UploadChunkDto>;
    readonly payload: Buffer;
};

/** Splits a payload the way the web client does: base64 chunks + sha256 (base64) of the whole payload */
const buildChunkedPayload = (payload: Buffer, chunkCount: number, uploadId = UPLOAD_ID): ChunkedPayload => {
    const checksum = createHash("sha256").update(payload).digest("base64");
    const chunkSize = Math.ceil(payload.length / chunkCount);
    const chunks = Array.from({ length: chunkCount }, (_, index) => ({
        chunkB64: payload.subarray(index * chunkSize, (index + 1) * chunkSize).toString("base64"),
        checksum,
        encoding: "gzip" as const,
        index,
        total: chunkCount,
        uploadId,
    }));

    return ({ checksum, chunks, payload });
};

describe("FilesService", () => {
    let prisma: PrismaMock;
    let redis: RedisFake;
    let service: FilesService;
    let deleteObjects: jest.Mock<Promise<Array<string>>, [Array<string>, string]>;

    const givenPreparationIsOwned = () => prisma.preparation.findFirst.mockResolvedValue({ id: PREPARATION_ID });
    const givenPreparationIsNotOwned = () => prisma.preparation.findFirst.mockResolvedValue(null);
    /** pdfFile.count answers how many of the requested ids belong to the preparation */
    const givenFilesInPreparation = (count: number) => prisma.pdfFile.count.mockResolvedValue(count);

    beforeEach(() => {
        prisma = createPrismaMock();
        redis = new RedisFake();
        deleteObjects = jest.fn(async (_keys: Array<string>, _userId: string) => [] as Array<string>);
        service = new FilesService(asPrismaService(prisma), redis.asRedis(), { deleteObjects } as unknown as PresignService);
    });

    describe("assertPreparation", () => {
        it("scopes the preparation lookup to workspaces owned by the user", async () => {
            givenPreparationIsOwned();

            await service.assertPreparation(USER_ID, PREPARATION_ID);

            expect(prisma.preparation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: PREPARATION_ID, workspace: { userId: USER_ID } },
            }));
        });

        it("throws NotFoundException when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();

            await expect(service.assertPreparation(USER_ID, PREPARATION_ID)).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("create", () => {
        const dto = { filePath: buildEnvelope(16), id: NEW_FILE_ID, name: buildEnvelope(10), s3Key: "pdf/2026-01-01/user-1/a.pdf" };

        it("creates the file with the client id and empty actions in an owned preparation", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.create.mockResolvedValue({ id: NEW_FILE_ID });

            await service.create(USER_ID, PREPARATION_ID, dto);

            expect(prisma.pdfFile.create).toHaveBeenCalledWith({ data: { ...dto, actions: "", language: undefined, preparationId: PREPARATION_ID } });
        });

        it("writes only the whitelisted fields, never other keys of the DTO object", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.create.mockResolvedValue({ id: NEW_FILE_ID });
            const smuggled = { ...dto, actions: "plaintext", language: "en", preparationId: "someone-elses-prep" };

            await service.create(USER_ID, PREPARATION_ID, smuggled as never);

            expect(prisma.pdfFile.create).toHaveBeenCalledWith({
                data: {
                    actions: "",
                    filePath: dto.filePath,
                    id: NEW_FILE_ID,
                    language: "en",
                    name: dto.name,
                    preparationId: PREPARATION_ID,
                    s3Key: dto.s3Key,
                },
            });
        });

        it("returns the existing row unchanged when the id is already a file of the same preparation (retried create)", async () => {
            givenPreparationIsOwned();
            const existing = { id: NEW_FILE_ID, preparationId: PREPARATION_ID, name: dto.name };
            prisma.pdfFile.create.mockRejectedValue(uniqueViolation());
            prisma.pdfFile.findFirst.mockResolvedValue(existing);

            await expect(service.create(USER_ID, PREPARATION_ID, dto)).resolves.toBe(existing);
            expect(prisma.pdfFile.findFirst).toHaveBeenCalledWith({ where: { id: NEW_FILE_ID, preparationId: PREPARATION_ID } });
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("throws 409 id_conflict when the id belongs to a file of another preparation or user", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.create.mockRejectedValue(uniqueViolation());
            prisma.pdfFile.findFirst.mockResolvedValue(null);

            const failure = service.create(USER_ID, PREPARATION_ID, dto);

            await expect(failure).rejects.toBeInstanceOf(ConflictException);
            await expect(failure).rejects.toThrow("id_conflict");
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("rethrows other database errors unchanged", async () => {
            givenPreparationIsOwned();
            const failure = new Error("connection lost");
            prisma.pdfFile.create.mockRejectedValue(failure);

            await expect(service.create(USER_ID, PREPARATION_ID, dto)).rejects.toBe(failure);
            expect(prisma.pdfFile.findFirst).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and creates nothing when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();

            await expect(service.create(USER_ID, PREPARATION_ID, dto)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.create).not.toHaveBeenCalled();
        });

        it("throws BadRequestException when name or s3Key is missing", async () => {
            await expect(service.create(USER_ID, PREPARATION_ID, { ...dto, s3Key: "" })).rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.pdfFile.create).not.toHaveBeenCalled();
        });
    });

    describe("getActions", () => {
        it("returns the stored actions of a file of the preparation", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.findUnique.mockResolvedValue({ id: FILE_ID, preparationId: PREPARATION_ID, actions: "b64" });

            await expect(service.getActions(USER_ID, PREPARATION_ID, FILE_ID)).resolves.toEqual({ fileId: FILE_ID, actions: "b64" });
        });

        it("throws NotFoundException when the file belongs to another preparation", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.findUnique.mockResolvedValue({ id: FILE_ID, preparationId: "other-prep", actions: "b64" });

            await expect(service.getActions(USER_ID, PREPARATION_ID, FILE_ID)).rejects.toBeInstanceOf(NotFoundException);
        });

        it("throws NotFoundException when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();

            await expect(service.getActions(USER_ID, PREPARATION_ID, FILE_ID)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.findUnique).not.toHaveBeenCalled();
        });
    });

    describe("getAll", () => {
        it("throws NotFoundException and reads nothing when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();

            await expect(service.getAll(USER_ID, PREPARATION_ID)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.findMany).not.toHaveBeenCalled();
        });

        it("lists the files of an owned preparation", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.findMany.mockResolvedValue([{ id: FILE_ID }]);

            await expect(service.getAll(USER_ID, PREPARATION_ID)).resolves.toEqual([{ id: FILE_ID }]);
            expect(prisma.pdfFile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { preparationId: PREPARATION_ID } }));
        });
    });

    describe("patch", () => {
        it("updates every file when they all belong to the owned preparation", async () => {
            givenPreparationIsOwned();
            givenFilesInPreparation(2);
            prisma.pdfFile.update.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id }));

            const patched = await service.patch(USER_ID, PREPARATION_ID, {
                files: [{ id: "file-1", name: "a.pdf" }, { id: "file-2", name: "b.pdf" }] as never,
            });

            expect(patched).toEqual([{ id: "file-1" }, { id: "file-2" }]);
            expect(prisma.pdfFile.update).toHaveBeenNthCalledWith(1, { where: { id: "file-1" }, data: { name: "a.pdf" } });
        });

        it("counts unique ids within the preparation (duplicates don't fake a match)", async () => {
            givenPreparationIsOwned();
            givenFilesInPreparation(1);
            prisma.pdfFile.update.mockResolvedValue({});

            await service.patch(USER_ID, PREPARATION_ID, { files: [{ id: "file-1" }, { id: "file-1" }] as never });

            expect(prisma.pdfFile.count).toHaveBeenCalledWith({ where: { id: { in: ["file-1"] }, preparationId: PREPARATION_ID } });
        });

        it("throws NotFoundException and writes nothing when one file belongs to another preparation", async () => {
            givenPreparationIsOwned();
            givenFilesInPreparation(1);

            await expect(service.patch(USER_ID, PREPARATION_ID, {
                files: [{ id: "file-1" }, { id: "foreign-file" }] as never,
            })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and writes nothing when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();

            await expect(service.patch(USER_ID, PREPARATION_ID, { files: [{ id: "file-1" }] as never })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.count).not.toHaveBeenCalled();
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });
    });

    describe("patchOne", () => {
        it("updates a file of the owned preparation", async () => {
            givenPreparationIsOwned();
            givenFilesInPreparation(1);
            prisma.pdfFile.update.mockResolvedValue({ id: FILE_ID, language: "fr" });

            await expect(service.patchOne(USER_ID, PREPARATION_ID, FILE_ID, { language: "fr" })).resolves.toEqual({ id: FILE_ID, language: "fr" });
            expect(prisma.pdfFile.update).toHaveBeenCalledWith({ where: { id: FILE_ID }, data: { language: "fr" } });
        });

        it("throws NotFoundException and writes nothing when the file belongs to another preparation", async () => {
            givenPreparationIsOwned();
            givenFilesInPreparation(0);

            await expect(service.patchOne(USER_ID, PREPARATION_ID, "foreign-file", { name: "x" })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and writes nothing when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();

            await expect(service.patchOne(USER_ID, PREPARATION_ID, FILE_ID, { name: "x" })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });
    });

    describe("receiveChunk", () => {
        beforeEach(() => {
            givenPreparationIsOwned();
            givenFilesInPreparation(1);
        });

        it("acknowledges a partial upload with the received count", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);

            const result = await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            expect(result).toEqual({ received: 1, total: 3 });
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("stores the reassembled payload once the last chunk arrives, then clears Redis", async () => {
            const { chunks, payload } = buildChunkedPayload(buildActionsPayload(), 3);

            let lastResult: unknown;
            for (const chunk of chunks) lastResult = await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunk);

            expect(lastResult).toEqual({ completed: true });
            expect(prisma.pdfFile.update).toHaveBeenCalledWith({ where: { id: FILE_ID }, data: { actions: payload.toString("base64") } });
            expect(redis.hasKey(META_KEY)).toBe(false);
            expect(redis.hasKey(CHUNKS_KEY)).toBe(false);
        });

        it("reassembles chunks in numeric index order regardless of arrival order", async () => {
            // 12 chunks: a lexical sort would put "10" and "11" before "2"
            const { chunks, payload } = buildChunkedPayload(buildActionsPayload(), 12);
            const shuffled = [11, 2, 0, 10, 5, 1, 9, 3, 8, 4, 7, 6].map((index) => chunks[index]);

            for (const chunk of shuffled) await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunk);

            expect(prisma.pdfFile.update).toHaveBeenCalledWith({ where: { id: FILE_ID }, data: { actions: payload.toString("base64") } });
        });

        it("ignores a re-sent chunk instead of counting it twice", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);

            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);
            const result = await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            expect(result).toEqual({ received: 1, total: 3 });
        });

        it("sets a 15-minute TTL on the upload metadata", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);

            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            expect(redis.ttlOf(META_KEY)).toBe(900);
        });

        it("sets a TTL on the chunks hash so abandoned uploads expire (B1)", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);

            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            expect(redis.ttlOf(CHUNKS_KEY)).toBe(900);
            expect(redis.ttlOf(META_KEY)).toBe(900);
        });

        it("refreshes the TTL of both keys on every new chunk", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);
            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);
            redis.expire.mockClear();

            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[1]);

            expect(redis.expire).toHaveBeenCalledWith(META_KEY, 900);
            expect(redis.expire).toHaveBeenCalledWith(CHUNKS_KEY, 900);
        });

        it("throws BadRequestException, stores nothing and clears Redis when the checksum does not match", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(200), 2);
            const tampered = { ...chunks[1], chunkB64: randomBytes(100).toString("base64") };

            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, tampered)).rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
            expect(redis.hasKey(META_KEY)).toBe(false);
            expect(redis.hasKey(CHUNKS_KEY)).toBe(false);
        });

        it.each([
            ["plaintext JSON", "[{\"type\":\"highlight\",\"text\":\"General Assembly\"}]"],
            ["the legacy {iv, payload} JSON", "{\"iv\":[1,2,3],\"payload\":[4,5,6]}"],
            ["a v1 envelope", "enc:v1:" + randomBytes(60).toString("base64url")],
            ["an empty string", ""],
        ])("throws 400 invalid_actions, stores nothing and clears Redis when the actions are %s", async (_, text) => {
            const { chunks } = buildChunkedPayload(gzipSync(Buffer.from(text, "utf8")), 1);

            const failure = service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            await expect(failure).rejects.toBeInstanceOf(BadRequestException);
            await expect(failure).rejects.toThrow("invalid_actions");
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
            expect(redis.hasKey(META_KEY)).toBe(false);
            expect(redis.hasKey(CHUNKS_KEY)).toBe(false);
        });

        it("throws 400 invalid_actions and clears Redis when the payload is not gzip data", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);

            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);
            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[1]);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[2])).rejects.toThrow("invalid_actions");
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
            expect(redis.hasKey(META_KEY)).toBe(false);
            expect(redis.hasKey(CHUNKS_KEY)).toBe(false);
        });

        it("throws 400 invalid_actions when the payload decompresses above the 50 MiB cap (gzip bomb)", async () => {
            const bomb = gzipSync(Buffer.concat([Buffer.from("enc:v2:"), Buffer.alloc(51 * 1024 * 1024, "A")]));
            expect(bomb.length).toBeLessThan(200 * 1024);
            const { chunks } = buildChunkedPayload(bomb, 1);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0])).rejects.toThrow("invalid_actions");
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
            expect(redis.hasKey(META_KEY)).toBe(false);
        });

        it("rejects with 409 Conflict a chunk whose upload id was started for another file (B17)", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(200), 2);
            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, "file-2", chunks[1])).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("rejects with 409 Conflict a chunk whose upload id was started for another preparation", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(200), 2);
            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            await expect(service.receiveChunk(USER_ID, "prep-2", FILE_ID, chunks[1])).rejects.toBeInstanceOf(ConflictException);
        });

        it.each([
            ["equal to total", 2],
            ["greater than total", 5],
            ["negative", -1],
        ])("throws BadRequestException and touches no Redis key for an index %s (B17)", async (_, index) => {
            const { chunks } = buildChunkedPayload(randomBytes(200), 2);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, { ...chunks[0], index })).rejects.toBeInstanceOf(BadRequestException);
            expect(redis.exists).not.toHaveBeenCalled();
            expect(redis.hset).not.toHaveBeenCalled();
        });

        it("throws BadRequestException when a chunk announces a different total than the upload (B17)", async () => {
            const { chunks } = buildChunkedPayload(randomBytes(300), 3);
            await service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0]);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, { ...chunks[1], total: 2 })).rejects.toBeInstanceOf(BadRequestException);
            expect(redis.hexists).not.toHaveBeenCalledWith(CHUNKS_KEY, "1");
        });

        it("throws NotFoundException and touches neither Redis nor the DB when the file belongs to another preparation", async () => {
            givenFilesInPreparation(0);
            const { chunks } = buildChunkedPayload(randomBytes(100), 1);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, "foreign-file", chunks[0])).rejects.toBeInstanceOf(NotFoundException);
            expect(redis.exists).not.toHaveBeenCalled();
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and touches neither Redis nor the DB when the preparation belongs to another user", async () => {
            givenPreparationIsNotOwned();
            const { chunks } = buildChunkedPayload(randomBytes(100), 1);

            await expect(service.receiveChunk(USER_ID, PREPARATION_ID, FILE_ID, chunks[0])).rejects.toBeInstanceOf(NotFoundException);
            expect(redis.exists).not.toHaveBeenCalled();
            expect(prisma.pdfFile.update).not.toHaveBeenCalled();
        });
    });

    describe("remove (B18)", () => {
        const S3_KEY = `pdf/2026-03-04/${USER_ID}/a.pdf`;

        it("deletes the row of a file of an owned preparation, then its S3 object", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.findFirst.mockResolvedValue({ id: "file-1", s3Key: S3_KEY });
            prisma.pdfFile.count.mockResolvedValue(0);
            prisma.vocabularyOccurrence.findMany.mockResolvedValue([{ termId: "term-1" }, { termId: "term-1" }, { termId: "term-2" }]);

            await expect(service.remove(USER_ID, PREPARATION_ID, "file-1")).resolves.toEqual({ id: "file-1" });

            expect(prisma.pdfFile.findFirst).toHaveBeenCalledWith({
                where: { id: "file-1", preparationId: PREPARATION_ID },
                select: { id: true, s3Key: true },
            });
            expect(prisma.pdfFile.delete).toHaveBeenCalledWith({ where: { id: "file-1" } });
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.preparationVocabularyTerm.deleteMany).toHaveBeenCalledWith({
                where: {
                    preparationId: PREPARATION_ID,
                    termId: { in: ["term-1", "term-2"] },
                    term: { occurrences: { none: { pdfFile: { preparationId: PREPARATION_ID } } } },
                },
            });
            expect(deleteObjects).toHaveBeenCalledWith([S3_KEY], USER_ID);
        });

        it("keeps the S3 object while another row still references it", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.findFirst.mockResolvedValue({ id: "file-1", s3Key: S3_KEY });
            prisma.pdfFile.count.mockResolvedValue(1);
            prisma.vocabularyOccurrence.findMany.mockResolvedValue([]);

            await service.remove(USER_ID, PREPARATION_ID, "file-1");

            expect(prisma.preparationVocabularyTerm.deleteMany).not.toHaveBeenCalled();
            expect(deleteObjects).not.toHaveBeenCalled();
        });

        it("throws 404 for a file of another preparation (or already deleted) and deletes nothing", async () => {
            givenPreparationIsOwned();
            prisma.pdfFile.findFirst.mockResolvedValue(null);

            await expect(service.remove(USER_ID, PREPARATION_ID, "file-1")).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.delete).not.toHaveBeenCalled();
            expect(deleteObjects).not.toHaveBeenCalled();
        });

        it("throws 404 for a preparation the user does not own", async () => {
            givenPreparationIsNotOwned();

            await expect(service.remove(USER_ID, PREPARATION_ID, "file-1")).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.pdfFile.findFirst).not.toHaveBeenCalled();
        });
    });
});
