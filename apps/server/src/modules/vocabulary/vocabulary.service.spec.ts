import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { UpsertVocabularyTermDto } from "./dto";
import { VocabularyService } from "./vocabulary.service";

const USER_ID = "user-1";
const OTHER_USER_ID = "user-2";
const WORKSPACE_ID = "ws-1";
const PREPARATION_ID = "prep-1";
const TERM_ID = "term-1";

const OWNED_PREPARATION = { id: PREPARATION_ID, workspaceId: WORKSPACE_ID, workspace: { userId: USER_ID } };
const OCCURRENCE = { filePath: "/a.pdf", language: "en", pageIndex: 2, pdfFileId: "file-1", text: "General Assembly" };

const buildTermDto = (overrides: Partial<UpsertVocabularyTermDto> = {}): UpsertVocabularyTermDto => ({
    colorJson: { color: "red" },
    translations: { en: "General Assembly", fr: "Assemblée générale" },
    ...overrides,
});

describe("VocabularyService", () => {
    let prisma: PrismaMock;
    let service: VocabularyService;

    const givenPreparationIsOwned = () => prisma.preparation.findUnique.mockResolvedValue(OWNED_PREPARATION);
    /** Makes every create/update/findUniqueOrThrow on vocabularyTerm echo a term with a predictable id */
    const givenTermWritesSucceed = () => {
        let createdCount = 0;
        prisma.vocabularyTerm.create.mockImplementation(async () => ({ id: `new-term-${++createdCount}` }));
        prisma.vocabularyTerm.update.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id }));
        prisma.vocabularyTerm.findUniqueOrThrow.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, translations: {} }));
    };

    beforeEach(() => {
        prisma = createPrismaMock();
        service = new VocabularyService(asPrismaService(prisma));
    });

    describe("preparation ownership (shared by every preparation-scoped method)", () => {
        const callers: Array<[string, () => Promise<unknown>]> = [
            ["listForPreparation", () => service.listForPreparation(USER_ID, WORKSPACE_ID, PREPARATION_ID)],
            ["createOne", () => service.createOne(USER_ID, WORKSPACE_ID, PREPARATION_ID, buildTermDto())],
            ["upsertBulk", () => service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto()])],
            ["detachFromPreparation", () => service.detachFromPreparation(USER_ID, WORKSPACE_ID, PREPARATION_ID, TERM_ID)],
        ];

        it.each(callers)("%s throws NotFoundException and writes nothing when the preparation belongs to another user", async (_, call) => {
            prisma.preparation.findUnique.mockResolvedValue({ ...OWNED_PREPARATION, workspace: { userId: OTHER_USER_ID } });

            await expect(call()).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
            expect(prisma.preparationVocabularyTerm.delete).not.toHaveBeenCalled();
        });

        it.each(callers)("%s throws NotFoundException when the preparation does not exist", async (_, call) => {
            prisma.preparation.findUnique.mockResolvedValue(null);

            await expect(call()).rejects.toBeInstanceOf(NotFoundException);
        });

        it.each(callers)("%s throws BadRequestException when the preparation is in another workspace of the user", async (_, call) => {
            prisma.preparation.findUnique.mockResolvedValue({ ...OWNED_PREPARATION, workspaceId: "ws-other" });

            await expect(call()).rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });
    });

    describe("listForWorkspace", () => {
        it("looks the workspace up by id AND owner", async () => {
            prisma.workspace.findFirst.mockResolvedValue({ id: WORKSPACE_ID });
            prisma.vocabularyTerm.findMany.mockResolvedValue([]);

            await service.listForWorkspace(USER_ID, WORKSPACE_ID);

            expect(prisma.workspace.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: WORKSPACE_ID, userId: USER_ID } }));
        });

        it("throws NotFoundException and reads no term when the workspace belongs to another user", async () => {
            prisma.workspace.findFirst.mockResolvedValue(null);

            await expect(service.listForWorkspace(USER_ID, WORKSPACE_ID)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.vocabularyTerm.findMany).not.toHaveBeenCalled();
        });

        it("formats terms with their first occurrence (kept for compatibility), all occurrences and color (A7)", async () => {
            const secondOccurrence = { ...OCCURRENCE, pageIndex: 9 };
            prisma.workspace.findFirst.mockResolvedValue({ id: WORKSPACE_ID });
            prisma.vocabularyTerm.findMany.mockResolvedValue([
                { id: TERM_ID, colorJson: { color: "red" }, translations: { fr: "AG" }, occurrences: [OCCURRENCE, secondOccurrence] },
            ]);

            const terms = await service.listForWorkspace(USER_ID, WORKSPACE_ID);

            expect(terms).toEqual([{
                id: TERM_ID,
                clientId: undefined,
                occurrence: OCCURRENCE,
                occurrences: [OCCURRENCE, secondOccurrence],
                color: { color: "red" },
                translations: { fr: "AG" },
            }]);
        });

        it("orders occurrences oldest first so `occurrence` is stable", async () => {
            prisma.workspace.findFirst.mockResolvedValue({ id: WORKSPACE_ID });
            prisma.vocabularyTerm.findMany.mockResolvedValue([]);

            await service.listForWorkspace(USER_ID, WORKSPACE_ID);

            const [{ select }] = prisma.vocabularyTerm.findMany.mock.calls[0] as unknown as [{ select: { occurrences: { orderBy: unknown } } }];
            expect(select.occurrences.orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);
        });
    });

    describe("listForPreparation", () => {
        it("returns the formatted terms linked to the preparation", async () => {
            givenPreparationIsOwned();
            prisma.preparationVocabularyTerm.findMany.mockResolvedValue([
                { term: { id: TERM_ID, colorJson: null, translations: { fr: "AG" }, occurrences: [] } },
            ]);

            const terms = await service.listForPreparation(USER_ID, WORKSPACE_ID, PREPARATION_ID);

            expect(terms).toEqual([{ id: TERM_ID, occurrence: undefined, occurrences: [], color: null, translations: { fr: "AG" } }]);
            expect(prisma.preparationVocabularyTerm.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { preparationId: PREPARATION_ID } }));
        });
    });

    describe("createOne", () => {
        it("creates the term and links it to the workspace and the preparation", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();

            const result = await service.createOne(USER_ID, WORKSPACE_ID, PREPARATION_ID, buildTermDto());

            expect(result).toEqual(expect.objectContaining({ id: "new-term-1", workspaceId: WORKSPACE_ID, preparationId: PREPARATION_ID }));
            expect(prisma.workspaceVocabularyTerm.upsert).toHaveBeenCalledWith(expect.objectContaining({
                create: { workspaceId: WORKSPACE_ID, termId: "new-term-1" },
            }));
            expect(prisma.preparationVocabularyTerm.upsert).toHaveBeenCalledWith(expect.objectContaining({
                create: { preparationId: PREPARATION_ID, termId: "new-term-1" },
            }));
        });

        it("throws BadRequestException when translations are empty", async () => {
            givenPreparationIsOwned();

            await expect(service.createOne(USER_ID, WORKSPACE_ID, PREPARATION_ID, buildTermDto({ translations: {} })))
                .rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("updates an existing term only when it is linked to the workspace", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.workspaceVocabularyTerm.findUnique.mockResolvedValue({ termId: TERM_ID });

            await service.createOne(USER_ID, WORKSPACE_ID, PREPARATION_ID, buildTermDto({ id: TERM_ID }));

            expect(prisma.workspaceVocabularyTerm.findUnique).toHaveBeenCalledWith(expect.objectContaining({
                where: { workspaceId_termId: { workspaceId: WORKSPACE_ID, termId: TERM_ID } },
            }));
            expect(prisma.vocabularyTerm.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: TERM_ID } }));
            expect(prisma.vocabularyTerm.create).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and modifies nothing when the term id is not linked to the workspace", async () => {
            givenPreparationIsOwned();
            prisma.workspaceVocabularyTerm.findUnique.mockResolvedValue(null);

            await expect(service.createOne(USER_ID, WORKSPACE_ID, PREPARATION_ID, buildTermDto({ id: "someone-elses-term" })))
                .rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.vocabularyTerm.update).not.toHaveBeenCalled();
            expect(prisma.workspaceVocabularyTerm.upsert).not.toHaveBeenCalled();
            expect(prisma.preparationVocabularyTerm.upsert).not.toHaveBeenCalled();
        });

        it("maps a term deleted meanwhile (P2025) to NotFoundException", async () => {
            givenPreparationIsOwned();
            prisma.workspaceVocabularyTerm.findUnique.mockResolvedValue({ termId: TERM_ID });
            prisma.vocabularyTerm.update.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError("Record not found", { code: "P2025", clientVersion: "test" }),
            );

            await expect(service.createOne(USER_ID, WORKSPACE_ID, PREPARATION_ID, buildTermDto({ id: TERM_ID })))
                .rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("upsertBulk", () => {
        it("upserts every term inside a single transaction and returns them in order", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            const items = [buildTermDto(), buildTermDto({ translations: { en: "Security Council" } })];

            const results = await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, items);

            expect(results.map(({ id }) => id)).toEqual(["new-term-1", "new-term-2"]);
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        });

        it("creates a new term with its client id (B22)", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.vocabularyTerm.findFirst.mockResolvedValue(null);

            await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto({ clientId: "client-1" })]);

            expect(prisma.vocabularyTerm.findFirst).toHaveBeenCalledWith({
                where: { clientId: "client-1", workspaces: { some: { workspaceId: WORKSPACE_ID } } },
                select: { id: true },
            });
            expect(prisma.vocabularyTerm.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ clientId: "client-1" }),
            });
        });

        it("reuses the term already created with the same client id in the workspace when a bulk is retried (B22)", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.vocabularyTerm.findFirst.mockResolvedValue({ id: "already-created" });
            prisma.pdfFile.count.mockResolvedValue(1);

            const results = await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto({ clientId: "client-1", occurrence: OCCURRENCE })]);

            expect(prisma.vocabularyTerm.create).not.toHaveBeenCalled();
            expect(prisma.vocabularyTerm.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "already-created" } }));
            expect(prisma.vocabularyOccurrence.upsert).toHaveBeenCalledWith(expect.objectContaining({
                where: { pdfFileId_pageIndex_termId: { pdfFileId: "file-1", pageIndex: 2, termId: "already-created" } },
            }));
            expect(results.map(({ id }) => id)).toEqual(["already-created"]);
        });

        it("keeps two new terms with the same translations but different client ids", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.vocabularyTerm.findFirst.mockResolvedValue(null);

            const results = await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [
                buildTermDto({ clientId: "client-1" }),
                buildTermDto({ clientId: "client-2" }),
            ]);

            expect(results).toHaveLength(2);
        });

        it("deduplicates identical terms from the payload", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();

            const results = await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto(), buildTermDto()]);

            expect(results).toHaveLength(1);
            expect(prisma.vocabularyTerm.create).toHaveBeenCalledTimes(1);
        });

        it("keeps terms with the same translations but different colors", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();

            const results = await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [
                buildTermDto({ colorJson: { color: "red" } }),
                buildTermDto({ colorJson: { color: "blue" } }),
            ]);

            expect(results).toHaveLength(2);
        });

        it("throws BadRequestException when no term has translations", async () => {
            givenPreparationIsOwned();

            await expect(service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto({ translations: {} })]))
                .rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("upserts the occurrence on its (file, page, term) key", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.pdfFile.count.mockResolvedValue(1);

            await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto({ occurrence: OCCURRENCE })]);

            expect(prisma.vocabularyOccurrence.upsert).toHaveBeenCalledWith(expect.objectContaining({
                where: { pdfFileId_pageIndex_termId: { pdfFileId: "file-1", pageIndex: 2, termId: "new-term-1" } },
                create: { ...OCCURRENCE, termId: "new-term-1" },
            }));
        });

        it("updates the language of an existing occurrence (B9)", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.pdfFile.count.mockResolvedValue(1);

            await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto({ occurrence: { ...OCCURRENCE, language: "fr" } })]);

            expect(prisma.vocabularyOccurrence.upsert).toHaveBeenCalledWith(expect.objectContaining({
                update: { filePath: OCCURRENCE.filePath, language: "fr", text: OCCURRENCE.text },
            }));
        });

        it("checks all occurrence files against the preparation with a single count query (S3)", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.pdfFile.count.mockResolvedValue(2);

            await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [
                buildTermDto({ occurrence: OCCURRENCE }),
                buildTermDto({ translations: { en: "Security Council" }, occurrence: { ...OCCURRENCE, pageIndex: 3 } }),
                buildTermDto({ translations: { en: "Secretariat" }, occurrence: { ...OCCURRENCE, pdfFileId: "file-2" } }),
            ]);

            expect(prisma.pdfFile.count).toHaveBeenCalledTimes(1);
            expect(prisma.pdfFile.count).toHaveBeenCalledWith({
                where: { id: { in: ["file-1", "file-2"] }, preparationId: PREPARATION_ID },
            });
        });

        it("throws NotFoundException and writes nothing when an occurrence points to a file outside the preparation (S3)", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.pdfFile.count.mockResolvedValue(0);

            await expect(service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [
                buildTermDto({ occurrence: { ...OCCURRENCE, pdfFileId: "someone-elses-file" } }),
            ])).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
            expect(prisma.vocabularyOccurrence.upsert).not.toHaveBeenCalled();
        });

        it("skips the file check when no term carries an occurrence", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();

            await service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto()]);

            expect(prisma.pdfFile.count).not.toHaveBeenCalled();
        });

        it("refuses to update a term id that is not linked to the workspace", async () => {
            givenPreparationIsOwned();
            givenTermWritesSucceed();
            prisma.workspaceVocabularyTerm.findUnique.mockResolvedValue(null);

            await expect(service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto({ id: "someone-elses-term" })]))
                .rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.vocabularyTerm.update).not.toHaveBeenCalled();
        });

        it("retries the ownership check once on a transient P1017 error", async () => {
            jest.useFakeTimers();
            try {
                prisma.preparation.findUnique
                    .mockRejectedValueOnce(Object.assign(new Error("Server has closed the connection"), { code: "P1017" }))
                    .mockResolvedValue(OWNED_PREPARATION);
                givenTermWritesSucceed();

                const pending = service.upsertBulk(USER_ID, WORKSPACE_ID, PREPARATION_ID, [buildTermDto()]);
                await jest.runAllTimersAsync();

                await expect(pending).resolves.toHaveLength(1);
                expect(prisma.preparation.findUnique).toHaveBeenCalledTimes(2);
            } finally {
                jest.useRealTimers();
            }
        });
    });

    describe("detachFromPreparation", () => {
        it("removes only the preparation link, not the term", async () => {
            givenPreparationIsOwned();

            await expect(service.detachFromPreparation(USER_ID, WORKSPACE_ID, PREPARATION_ID, TERM_ID)).resolves.toEqual({ ok: true });
            expect(prisma.preparationVocabularyTerm.delete).toHaveBeenCalledWith({
                where: { preparationId_termId: { preparationId: PREPARATION_ID, termId: TERM_ID } },
            });
            expect(prisma.vocabularyTerm.delete).not.toHaveBeenCalled();
        });

        it("throws NotFoundException when the term is not linked to the preparation (P2025, B17)", async () => {
            givenPreparationIsOwned();
            prisma.preparationVocabularyTerm.delete.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError("Record to delete does not exist", { code: "P2025", clientVersion: "test" }),
            );

            await expect(service.detachFromPreparation(USER_ID, WORKSPACE_ID, PREPARATION_ID, TERM_ID)).rejects.toBeInstanceOf(NotFoundException);
        });

        it("rethrows other database errors unchanged", async () => {
            givenPreparationIsOwned();
            const failure = new Error("connection lost");
            prisma.preparationVocabularyTerm.delete.mockRejectedValue(failure);

            await expect(service.detachFromPreparation(USER_ID, WORKSPACE_ID, PREPARATION_ID, TERM_ID)).rejects.toBe(failure);
        });
    });

    describe("addWorkspaceTranslations", () => {
        const ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
        const givenWorkspace = () => prisma.workspace.findFirst.mockResolvedValue({ languages: ["en", "de"], nativeLanguage: "fr" });

        it("adds the missing translations with a compare-and-swap on the map read", async () => {
            givenWorkspace();
            const current = { en: "enc:v1:current", fr: "", de: "" };
            prisma.vocabularyTerm.findFirst.mockResolvedValue({ translations: current });
            prisma.vocabularyTerm.updateMany.mockResolvedValue({ count: 1 });

            const result = await service.addWorkspaceTranslations(USER_ID, WORKSPACE_ID, [{ id: TERM_ID, translations: { de: ENVELOPE } }]);

            expect(result).toEqual({ updated: 1, skipped: 0 });
            expect(prisma.workspace.findFirst).toHaveBeenCalledWith({ where: { id: WORKSPACE_ID, userId: USER_ID }, select: { languages: true, nativeLanguage: true } });
            expect(prisma.vocabularyTerm.findFirst).toHaveBeenCalledWith({
                where: { id: TERM_ID, workspaces: { some: { workspaceId: WORKSPACE_ID } } },
                select: { translations: true },
            });
            expect(prisma.vocabularyTerm.updateMany).toHaveBeenCalledWith({
                where: { id: TERM_ID, translations: { equals: current }, workspaces: { some: { workspaceId: WORKSPACE_ID } } },
                data: { translations: { ...current, de: ENVELOPE } },
            });
        });

        it("never overwrites a translation that already has a value", async () => {
            givenWorkspace();
            prisma.vocabularyTerm.findFirst.mockResolvedValue({ translations: { en: "enc:v1:current", de: "enc:v1:typed-meanwhile" } });

            const result = await service.addWorkspaceTranslations(USER_ID, WORKSPACE_ID, [{ id: TERM_ID, translations: { de: ENVELOPE } }]);

            expect(result).toEqual({ updated: 0, skipped: 1 });
            expect(prisma.vocabularyTerm.updateMany).not.toHaveBeenCalled();
        });

        it("skips a term that is not in the workspace or changed since it was read", async () => {
            givenWorkspace();
            prisma.vocabularyTerm.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ translations: { en: "x" } });
            prisma.vocabularyTerm.updateMany.mockResolvedValue({ count: 0 });

            const result = await service.addWorkspaceTranslations(USER_ID, WORKSPACE_ID, [
                { id: "foreign-term", translations: { de: ENVELOPE } },
                { id: TERM_ID, translations: { de: ENVELOPE } },
            ]);

            expect(result).toEqual({ updated: 0, skipped: 2 });
        });

        it("refuses plaintext values and languages outside the workspace, before writing anything", async () => {
            givenWorkspace();

            await expect(service.addWorkspaceTranslations(USER_ID, WORKSPACE_ID, [{ id: TERM_ID, translations: { de: "Generalversammlung" } }]))
                .rejects.toBeInstanceOf(BadRequestException);
            await expect(service.addWorkspaceTranslations(USER_ID, WORKSPACE_ID, [{ id: TERM_ID, translations: { it: ENVELOPE } }]))
                .rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.vocabularyTerm.updateMany).not.toHaveBeenCalled();
        });

        it("throws NotFoundException when the workspace belongs to another user", async () => {
            prisma.workspace.findFirst.mockResolvedValue(null);

            await expect(service.addWorkspaceTranslations(OTHER_USER_ID, WORKSPACE_ID, [{ id: TERM_ID, translations: { de: ENVELOPE } }]))
                .rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.vocabularyTerm.findFirst).not.toHaveBeenCalled();
        });
    });
});
