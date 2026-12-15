import { NotFoundException } from "@nestjs/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { PresignService } from "../storage/presign.service";

import { WorkspaceService } from "./workspace.service";

const OWNER_ID = "user-owner";
const OTHER_USER_ID = "user-other";
const WORKSPACE = { id: "ws-1", userId: OWNER_ID, name: "UN General Assembly", languages: ["en", "fr"], nativeLanguage: "fr" };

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
        it("creates the workspace for the authenticated user", async () => {
            prisma.workspace.create.mockResolvedValue(WORKSPACE);
            const dto = { name: WORKSPACE.name, languages: WORKSPACE.languages, nativeLanguage: "fr" };

            const created = await service.create(OWNER_ID, dto);

            expect(created).toBe(WORKSPACE);
            expect(prisma.workspace.create).toHaveBeenCalledWith({ data: { ...dto, userId: OWNER_ID } });
        });

        it("only writes the known fields, whatever the dto object carries (S1)", async () => {
            const dto = { name: "UN", languages: ["en"], nativeLanguage: "fr", userId: OTHER_USER_ID, colorPanelId: "panel-x" };

            await service.create(OWNER_ID, dto);

            const [{ data }] = prisma.workspace.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }];
            expect(Object.keys(data).sort()).toEqual(["languages", "name", "nativeLanguage", "userId"]);
            expect(data.userId).toBe(OWNER_ID);
        });
    });

    describe("findAll", () => {
        it("only lists the workspaces of the authenticated user", async () => {
            prisma.workspace.findMany.mockResolvedValue([WORKSPACE]);

            const workspaces = await service.findAll(OWNER_ID);

            expect(workspaces).toEqual([WORKSPACE]);
            expect(prisma.workspace.findMany).toHaveBeenCalledWith({ where: { userId: OWNER_ID } });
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

        it("never writes userId or colorPanelId, even when the body carries them (S1)", async () => {
            prisma.workspace.findUnique.mockResolvedValue(WORKSPACE);

            await service.update(OWNER_ID, WORKSPACE.id, { ...WORKSPACE, colorPanelId: "panel-x", userId: OTHER_USER_ID, name: "Renamed" });

            const [{ data }] = prisma.workspace.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }];
            expect(Object.keys(data).sort()).toEqual(["languages", "name", "nativeLanguage"]);
            expect(data).toEqual({ languages: WORKSPACE.languages, name: "Renamed", nativeLanguage: WORKSPACE.nativeLanguage });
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
});
