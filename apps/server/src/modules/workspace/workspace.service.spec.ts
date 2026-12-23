import { ConflictException, NotFoundException } from "@nestjs/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { PresignService } from "../storage/presign.service";

import { getRemovedLanguages, WorkspaceService } from "./workspace.service";

const OWNER_ID = "user-owner";
const OTHER_USER_ID = "user-other";
const WORKSPACE_ID = "6f1c1f3e-6a7b-4c84-9d6a-1c1b5b0f2a11";
const NAME = `enc:v2:${"A".repeat(40)}`;
const WORKSPACE = { id: WORKSPACE_ID, userId: OWNER_ID, name: NAME, languages: ["en", "fr"], nativeLanguage: "fr" };
const UNIQUE_VIOLATION = { code: "P2002" };

describe("WorkspaceService", () => {
    let prisma: PrismaMock;
    let service: WorkspaceService;
    let deleteObjects: jest.Mock<Promise<Array<string>>, [Array<string>, string]>;

    beforeEach(() => {
        prisma = createPrismaMock();
        deleteObjects = jest.fn(async (_keys: Array<string>, _userId: string) => [] as Array<string>);
        service = new WorkspaceService(asPrismaService(prisma), { deleteObjects } as unknown as PresignService);
    });

    describe("create", () => {
        it("creates the workspace for the authenticated user, with the client id", async () => {
            prisma.workspace.create.mockResolvedValue(WORKSPACE);
            const dto = { id: WORKSPACE_ID, name: WORKSPACE.name, languages: WORKSPACE.languages, nativeLanguage: "fr" };

            const created = await service.create(OWNER_ID, dto);

            expect(created).toBe(WORKSPACE);
            expect(prisma.workspace.create).toHaveBeenCalledWith({ data: { ...dto, userId: OWNER_ID } });
        });

        it("only writes the known fields, whatever the dto object carries (S1)", async () => {
            const dto = { id: WORKSPACE_ID, name: NAME, languages: ["en"], nativeLanguage: "fr", userId: OTHER_USER_ID };

            await service.create(OWNER_ID, dto);

            const [{ data }] = prisma.workspace.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }];
            expect(Object.keys(data).sort()).toEqual(["id", "languages", "name", "nativeLanguage", "userId"]);
            expect(data.userId).toBe(OWNER_ID);
        });

        it("links the color panel chosen at creation when it belongs to the user", async () => {
            prisma.colorPanel.findFirst.mockResolvedValue({ id: "panel-1" });
            const dto = { id: WORKSPACE_ID, name: NAME, languages: ["en"], nativeLanguage: "fr", colorPanelId: "panel-1" };

            await service.create(OWNER_ID, dto);

            expect(prisma.colorPanel.findFirst).toHaveBeenCalledWith({ where: { id: "panel-1", userId: OWNER_ID }, select: { id: true } });
            expect(prisma.workspace.create).toHaveBeenCalledWith({ data: { ...dto, userId: OWNER_ID } });
        });

        it("throws NotFoundException and creates nothing when the color panel belongs to another user", async () => {
            prisma.colorPanel.findFirst.mockResolvedValue(null);

            await expect(service.create(OWNER_ID, { id: WORKSPACE_ID, name: NAME, languages: ["en"], nativeLanguage: "fr", colorPanelId: "panel-x" }))
                .rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.workspace.create).not.toHaveBeenCalled();
        });

        it("returns the existing row unchanged when the id is already one of the user's workspaces (lost response retry)", async () => {
            prisma.workspace.create.mockRejectedValue(UNIQUE_VIOLATION);
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            const created = await service.create(OWNER_ID, { id: WORKSPACE_ID, name: `enc:v2:${"B".repeat(40)}`, languages: ["de"], nativeLanguage: "it" });

            expect(created).toBe(WORKSPACE);
            expect(prisma.workspace.findUnique).toHaveBeenCalledWith({ where: { id: WORKSPACE_ID } });
            expect(prisma.workspace.create).toHaveBeenCalledTimes(1);
            expect(prisma.workspace.update).not.toHaveBeenCalled();
            expect(prisma.workspace.upsert).not.toHaveBeenCalled();
        });

        it("answers 409 id_conflict and writes nothing when the id belongs to another user's workspace", async () => {
            prisma.workspace.create.mockRejectedValue(UNIQUE_VIOLATION);
            prisma.workspace.findUnique.mockResolvedValue({ ...WORKSPACE, userId: OTHER_USER_ID });

            const attempt = service.create(OWNER_ID, { id: WORKSPACE_ID, name: NAME, languages: ["en"], nativeLanguage: "fr" });

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow("id_conflict");
            expect(prisma.workspace.update).not.toHaveBeenCalled();
            expect(prisma.workspace.upsert).not.toHaveBeenCalled();
        });

        it("rethrows database errors other than a unique violation", async () => {
            const failure = new Error("connection lost");
            prisma.workspace.create.mockRejectedValue(failure);

            await expect(service.create(OWNER_ID, { id: WORKSPACE_ID, name: NAME, languages: ["en"], nativeLanguage: "fr" })).rejects.toBe(failure);
            expect(prisma.workspace.findUnique).not.toHaveBeenCalled();
        });
    });

    describe("findAll", () => {
        it("only lists the workspaces of the authenticated user", async () => {
            prisma.workspace.findMany.mockResolvedValue([WORKSPACE]);

            const workspaces = await service.findAll(OWNER_ID);

            expect(workspaces).toEqual([WORKSPACE]);
            expect(prisma.workspace.findMany).toHaveBeenCalledWith({
                where: { userId: OWNER_ID },
                include: { _count: { select: { preparations: true, vocabularyTerms: true } } },
            });
        });
    });

    describe("findOne", () => {
        it("returns the workspace when it belongs to the user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await expect(service.findOne(OWNER_ID, WORKSPACE.id)).resolves.toBe(WORKSPACE);
        });

        it("throws NotFoundException when the workspace belongs to another user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await expect(service.findOne(OTHER_USER_ID, WORKSPACE.id)).rejects.toBeInstanceOf(NotFoundException);
        });

        it("throws NotFoundException when the workspace does not exist", async () => {
            prisma.workspace.findUnique.mockResolvedValue(null);

            await expect(service.findOne(OWNER_ID, "missing")).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("update", () => {
        it("updates the workspace when it belongs to the user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);
            prisma.workspace.update.mockResolvedValue({ ...WORKSPACE, name: "Renamed" });

            const updated = await service.update(OWNER_ID, WORKSPACE.id, { name: "Renamed" });

            expect(updated).toEqual({ ...WORKSPACE, name: "Renamed" });
            expect(prisma.workspace.update).toHaveBeenCalledWith({ where: { id: WORKSPACE.id }, data: { name: "Renamed" } });
        });

        it("throws NotFoundException and writes nothing when the workspace belongs to another user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await expect(service.update(OTHER_USER_ID, WORKSPACE.id, { name: "Hijacked" })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.workspace.update).not.toHaveBeenCalled();
        });

        it("never writes userId, even when the body carries it (S1)", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await service.update(OWNER_ID, WORKSPACE.id, { ...WORKSPACE, userId: OTHER_USER_ID, name: "Renamed" });

            const [{ data }] = prisma.workspace.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }];
            expect(data).toEqual({ languages: WORKSPACE.languages, name: "Renamed", nativeLanguage: WORKSPACE.nativeLanguage });
        });

        it("changes the color panel only to one of the user's panels", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);
            prisma.colorPanel.findFirst.mockResolvedValue({ id: "panel-1" });

            await service.update(OWNER_ID, WORKSPACE.id, { colorPanelId: "panel-1" });

            expect(prisma.colorPanel.findFirst).toHaveBeenCalledWith({ where: { id: "panel-1", userId: OWNER_ID }, select: { id: true } });
            expect(prisma.workspace.update).toHaveBeenCalledWith({ where: { id: WORKSPACE.id }, data: { colorPanelId: "panel-1" } });
        });

        it("throws NotFoundException and writes nothing when the color panel belongs to another user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);
            prisma.colorPanel.findFirst.mockResolvedValue(null);

            await expect(service.update(OWNER_ID, WORKSPACE.id, { colorPanelId: "panel-x" })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.workspace.update).not.toHaveBeenCalled();
        });

        it("removes, in the same transaction, the translations of the languages the workspace no longer uses", async () => {
            prisma.workspace.findUnique.mockResolvedValue({ ...WORKSPACE, languages: ["en", "de"], nativeLanguage: "fr" });
            prisma.vocabularyTerm.findMany.mockResolvedValue([
                { id: "term-1", translations: { en: "enc:v1:a", de: "enc:v1:b", fr: "enc:v1:c" } },
                { id: "term-2", translations: { en: "enc:v1:d", fr: "" } },
            ]);

            await service.update(OWNER_ID, WORKSPACE.id, { languages: ["en"] });

            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.vocabularyTerm.findMany).toHaveBeenCalledWith({
                // Terms shared with another workspace are left untouched
                where: { workspaces: { some: { workspaceId: WORKSPACE.id }, every: { workspaceId: WORKSPACE.id } } },
                select: { id: true, translations: true },
            });
            expect(prisma.vocabularyTerm.update).toHaveBeenCalledTimes(1);
            expect(prisma.vocabularyTerm.update).toHaveBeenCalledWith({
                where: { id: "term-1" },
                data: { translations: { en: "enc:v1:a", fr: "enc:v1:c" } },
            });
        });

        it("keeps the translations of a working language that becomes the native language", async () => {
            prisma.workspace.findUnique.mockResolvedValue({ ...WORKSPACE, languages: ["en", "de"], nativeLanguage: "fr" });

            await service.update(OWNER_ID, WORKSPACE.id, { languages: ["en", "fr"], nativeLanguage: "de" });

            expect(prisma.vocabularyTerm.findMany).not.toHaveBeenCalled();
        });

        it("doesn't touch the vocabulary when the languages don't change", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await service.update(OWNER_ID, WORKSPACE.id, { name: "Renamed", languages: ["fr", "en"] });

            expect(prisma.vocabularyTerm.findMany).not.toHaveBeenCalled();
        });
    });

    describe("remove", () => {
        it("deletes the workspace when it belongs to the user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);
            prisma.workspace.delete.mockResolvedValue(WORKSPACE);
            prisma.pdfFile.findMany.mockResolvedValue([]);
            prisma.workspaceVocabularyTerm.findMany.mockResolvedValue([]);

            await service.remove(OWNER_ID, WORKSPACE.id);

            expect(prisma.workspace.delete).toHaveBeenCalledWith({ where: { id: WORKSPACE.id } });
            expect(prisma.vocabularyTerm.deleteMany).not.toHaveBeenCalled();
            expect(deleteObjects).not.toHaveBeenCalled();
        });

        it("deletes, in the same transaction, the terms left without any workspace link (A12)", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);
            prisma.workspace.delete.mockResolvedValue(WORKSPACE);
            prisma.pdfFile.findMany.mockResolvedValue([]);
            prisma.workspaceVocabularyTerm.findMany.mockResolvedValue([{ termId: "term-1" }, { termId: "term-2" }]);

            await service.remove(OWNER_ID, WORKSPACE.id);

            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.workspaceVocabularyTerm.findMany).toHaveBeenCalledWith({ where: { workspaceId: WORKSPACE.id }, select: { termId: true } });
            expect(prisma.vocabularyTerm.deleteMany).toHaveBeenCalledWith({
                where: { id: { in: ["term-1", "term-2"] }, workspaces: { none: {} } },
            });
            const deleteOrder = prisma.workspace.delete.mock.invocationCallOrder[0];
            expect(prisma.vocabularyTerm.deleteMany.mock.invocationCallOrder[0]).toBeGreaterThan(deleteOrder);
        });

        it("deletes, best effort, the S3 objects of the workspace files (B18)", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);
            prisma.workspace.delete.mockResolvedValue(WORKSPACE);
            prisma.pdfFile.findMany.mockResolvedValue([{ s3Key: "pdf/d/u/a.pdf" }, { s3Key: "pdf/d/u/a.pdf" }]);
            prisma.workspaceVocabularyTerm.findMany.mockResolvedValue([]);

            await service.remove(OWNER_ID, WORKSPACE.id);

            expect(prisma.pdfFile.findMany).toHaveBeenCalledWith({ where: { preparation: { workspaceId: WORKSPACE.id } }, select: { s3Key: true } });
            expect(deleteObjects).toHaveBeenCalledWith(["pdf/d/u/a.pdf"], OWNER_ID);
        });

        it("throws NotFoundException and deletes nothing when the workspace belongs to another user", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await expect(service.remove(OTHER_USER_ID, WORKSPACE.id)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.workspace.delete).not.toHaveBeenCalled();
        });
    });

    describe("getRemovedLanguages", () => {
        it("lists the working and native languages that disappear", () => {
            expect(getRemovedLanguages({ languages: ["en", "de"], nativeLanguage: "fr" }, { languages: ["en"], nativeLanguage: "it" }))
                .toEqual(["de", "fr"]);
        });

        it("keeps the current value of the fields missing from the dto", () => {
            expect(getRemovedLanguages({ languages: ["en", "de"], nativeLanguage: "fr" }, { nativeLanguage: "de" })).toEqual(["fr"]);
            expect(getRemovedLanguages({ languages: ["en"], nativeLanguage: "fr" }, {})).toEqual([]);
        });
    });
});
