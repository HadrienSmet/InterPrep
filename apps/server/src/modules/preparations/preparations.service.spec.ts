import { ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { PresignService } from "../storage/presign.service";

import { PreparationsService } from "./preparations.service";

const USER_ID = "user-1";
const WORKSPACE_ID = "ws-1";
const PREPARATION_ID = "0b6f2d1a-3c4e-4f5a-8b9c-1d2e3f4a5b6c";
const TITLE = `enc:v2:${"A".repeat(40)}`;
const RENAMED = `enc:v2:${"B".repeat(40)}`;
const UNIQUE_VIOLATION = { code: "P2002" };

describe("PreparationsService", () => {
    let prisma: PrismaMock;
    let service: PreparationsService;
    let deleteObjects: jest.Mock<Promise<Array<string>>, [Array<string>, string]>;

    const givenWorkspaceIsOwned = () => prisma.workspace.findFirst.mockResolvedValue({ id: WORKSPACE_ID });
    const givenWorkspaceIsNotOwned = () => prisma.workspace.findFirst.mockResolvedValue(null);

    beforeEach(() => {
        prisma = createPrismaMock();
        deleteObjects = jest.fn(async (_keys: Array<string>, _userId: string) => [] as Array<string>);
        service = new PreparationsService(asPrismaService(prisma), { deleteObjects } as unknown as PresignService);
    });

    describe("assertWorkspace", () => {
        it("looks the workspace up by id AND owner", async () => {
            givenWorkspaceIsOwned();

            await service.assertWorkspace(USER_ID, WORKSPACE_ID);

            expect(prisma.workspace.findFirst).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: WORKSPACE_ID, userId: USER_ID },
            }));
        });

        it("throws NotFoundException when the workspace is not owned by the user", async () => {
            givenWorkspaceIsNotOwned();

            await expect(service.assertWorkspace(USER_ID, WORKSPACE_ID)).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("assertPreparation", () => {
        it("looks the preparation up inside the given workspace", async () => {
            prisma.preparation.findFirst.mockResolvedValue({ id: PREPARATION_ID });

            await service.assertPreparation(WORKSPACE_ID, PREPARATION_ID);

            expect(prisma.preparation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: PREPARATION_ID, workspaceId: WORKSPACE_ID },
            }));
        });

        it("throws NotFoundException when the preparation is not in the workspace", async () => {
            prisma.preparation.findFirst.mockResolvedValue(null);

            await expect(service.assertPreparation(WORKSPACE_ID, PREPARATION_ID)).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("create", () => {
        it("creates the preparation in an owned workspace with the client id and the title as sent", async () => {
            givenWorkspaceIsOwned();
            const created = { id: PREPARATION_ID, title: TITLE, workspaceId: WORKSPACE_ID };
            prisma.preparation.create.mockResolvedValue(created);

            const result = await service.create(USER_ID, WORKSPACE_ID, { id: PREPARATION_ID, title: TITLE });

            expect(result).toBe(created);
            expect(prisma.preparation.create).toHaveBeenCalledWith(expect.objectContaining({
                data: { id: PREPARATION_ID, title: TITLE, workspace: { connect: { id: WORKSPACE_ID } } },
            }));
        });

        it("throws NotFoundException and creates nothing when the workspace belongs to another user", async () => {
            givenWorkspaceIsNotOwned();

            await expect(service.create(USER_ID, WORKSPACE_ID, { id: PREPARATION_ID, title: TITLE })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.preparation.create).not.toHaveBeenCalled();
        });

        it("returns the existing row unchanged when the id is already a preparation of this workspace (lost response retry)", async () => {
            givenWorkspaceIsOwned();
            const existing = { id: PREPARATION_ID, title: TITLE, workspaceId: WORKSPACE_ID };
            prisma.preparation.create.mockRejectedValue(UNIQUE_VIOLATION);
            prisma.preparation.findUnique.mockResolvedValue(existing);

            const result = await service.create(USER_ID, WORKSPACE_ID, { id: PREPARATION_ID, title: RENAMED });

            expect(result).toBe(existing);
            expect(prisma.preparation.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: PREPARATION_ID } }));
            expect(prisma.preparation.create).toHaveBeenCalledTimes(1);
            expect(prisma.preparation.update).not.toHaveBeenCalled();
            expect(prisma.preparation.upsert).not.toHaveBeenCalled();
        });

        it.each([
            ["the user's own preparation in another workspace", { id: PREPARATION_ID, title: TITLE, workspaceId: "ws-own-other" }],
            ["another user's preparation", { id: PREPARATION_ID, title: TITLE, workspaceId: "ws-someone-else" }],
        ])("answers 409 id_conflict and writes nothing when the id is %s", async (_, existing) => {
            givenWorkspaceIsOwned();
            prisma.preparation.create.mockRejectedValue(UNIQUE_VIOLATION);
            prisma.preparation.findUnique.mockResolvedValue(existing);

            const attempt = service.create(USER_ID, WORKSPACE_ID, { id: PREPARATION_ID, title: TITLE });

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow("id_conflict");
            expect(prisma.preparation.update).not.toHaveBeenCalled();
            expect(prisma.preparation.upsert).not.toHaveBeenCalled();
        });

        it("maps a foreign-key violation (P2003) to NotFoundException", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.create.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError("FK violation", { code: "P2003", clientVersion: "test" }),
            );

            await expect(service.create(USER_ID, WORKSPACE_ID, { id: PREPARATION_ID, title: TITLE })).rejects.toBeInstanceOf(NotFoundException);
        });

        it("rethrows unexpected database errors untouched", async () => {
            givenWorkspaceIsOwned();
            const failure = new Error("connection lost");
            prisma.preparation.create.mockRejectedValue(failure);

            await expect(service.create(USER_ID, WORKSPACE_ID, { id: PREPARATION_ID, title: TITLE })).rejects.toBe(failure);
        });
    });

    describe("listByWorkspace", () => {
        it("lists the preparations of an owned workspace, newest first", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.findMany.mockResolvedValue([{ id: PREPARATION_ID }]);

            const preparations = await service.listByWorkspace(USER_ID, WORKSPACE_ID);

            expect(preparations).toEqual([{ id: PREPARATION_ID }]);
            expect(prisma.preparation.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { workspaceId: WORKSPACE_ID },
                orderBy: { createdAt: "desc" },
            }));
        });

        it("throws NotFoundException and reads nothing when the workspace belongs to another user", async () => {
            givenWorkspaceIsNotOwned();

            await expect(service.listByWorkspace(USER_ID, WORKSPACE_ID)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.preparation.findMany).not.toHaveBeenCalled();
        });
    });

    describe("patch", () => {
        it("renames a preparation of an owned workspace", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.findFirst.mockResolvedValue({ id: PREPARATION_ID });
            prisma.preparation.update.mockResolvedValue({ id: PREPARATION_ID, title: RENAMED, workspaceId: WORKSPACE_ID });

            const patched = await service.patch(USER_ID, WORKSPACE_ID, PREPARATION_ID, { title: RENAMED });

            expect(patched).toEqual({ id: PREPARATION_ID, title: RENAMED, workspaceId: WORKSPACE_ID });
            expect(prisma.preparation.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: PREPARATION_ID },
                data: { title: RENAMED },
            }));
        });

        it("throws NotFoundException and writes nothing when the workspace belongs to another user", async () => {
            givenWorkspaceIsNotOwned();

            await expect(service.patch(USER_ID, WORKSPACE_ID, PREPARATION_ID, { title: RENAMED })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.preparation.update).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and writes nothing when the preparation is in another workspace", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.findFirst.mockResolvedValue(null);

            await expect(service.patch(USER_ID, WORKSPACE_ID, "foreign-prep", { title: RENAMED })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.preparation.update).not.toHaveBeenCalled();
        });
    });

    describe("remove (B18)", () => {
        it("deletes an owned preparation (rows cascade) then the S3 objects no other row references", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.findFirst.mockResolvedValue({ id: PREPARATION_ID });
            prisma.pdfFile.findMany
                .mockResolvedValueOnce([{ s3Key: "pdf/d/user-1/a.pdf" }, { s3Key: "pdf/d/user-1/b.pdf" }, { s3Key: "pdf/d/user-1/a.pdf" }])
                .mockResolvedValueOnce([{ s3Key: "pdf/d/user-1/b.pdf" }]);

            await expect(service.remove(USER_ID, WORKSPACE_ID, PREPARATION_ID)).resolves.toEqual({ id: PREPARATION_ID });

            expect(prisma.preparation.delete).toHaveBeenCalledWith({ where: { id: PREPARATION_ID } });
            expect(deleteObjects).toHaveBeenCalledWith(["pdf/d/user-1/a.pdf"], USER_ID);
        });

        it("does not touch S3 for a preparation without files", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.findFirst.mockResolvedValue({ id: PREPARATION_ID });
            prisma.pdfFile.findMany.mockResolvedValue([]);

            await service.remove(USER_ID, WORKSPACE_ID, PREPARATION_ID);

            expect(deleteObjects).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and deletes nothing for a preparation of another workspace / user", async () => {
            givenWorkspaceIsOwned();
            prisma.preparation.findFirst.mockResolvedValue(null);

            await expect(service.remove(USER_ID, WORKSPACE_ID, "foreign-prep")).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.preparation.delete).not.toHaveBeenCalled();

            givenWorkspaceIsNotOwned();
            await expect(service.remove(USER_ID, WORKSPACE_ID, PREPARATION_ID)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.preparation.delete).not.toHaveBeenCalled();
        });
    });
});
