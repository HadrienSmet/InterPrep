import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { ColorPanelService } from "./color-panel.service";

const USER_ID = "user-1";
const PANEL_ID = "6f1c1f3e-6a7b-4c84-9d6a-1c1b5b0f2a11";
const SWATCH_ID = "0b6f2d1a-3c4e-4f5a-8b9c-1d2e3f4a5b6c";
const NEW_SWATCH_ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const FOREIGN_SWATCH_ID = "11111111-2222-4333-8444-555555555555";
const NAME = `enc:v2:${"A".repeat(40)}`;
const RED = `enc:v2:${"R".repeat(40)}`;
const BLUE = `enc:v2:${"B".repeat(40)}`;
const PANEL = { id: PANEL_ID, name: NAME, userId: USER_ID, colors: [{ id: SWATCH_ID, name: RED, value: "rgb(230,0,0)" }] };
const UNIQUE_VIOLATION = { code: "P2002" };

describe("ColorPanelService", () => {
    let prisma: PrismaMock;
    let service: ColorPanelService;

    const givenPanelIsOwned = () => prisma.colorPanel.findFirst.mockResolvedValue(PANEL);
    const givenPanelIsNotOwned = () => prisma.colorPanel.findFirst.mockResolvedValue(null);

    beforeEach(() => {
        prisma = createPrismaMock();
        service = new ColorPanelService(asPrismaService(prisma));
    });

    describe("create", () => {
        it("creates the panel and its swatches for the user, with the client ids", async () => {
            prisma.colorPanel.create.mockResolvedValue(PANEL);

            await service.create(USER_ID, { id: PANEL_ID, name: NAME, colors: [{ id: SWATCH_ID, name: RED, value: "rgb(230,0,0)" }] });

            expect(prisma.colorPanel.create).toHaveBeenCalledWith(expect.objectContaining({
                data: { id: PANEL_ID, name: NAME, userId: USER_ID, colors: { create: [{ id: SWATCH_ID, name: RED, value: "rgb(230,0,0)" }] } },
            }));
            expect(prisma.workspace.update).not.toHaveBeenCalled();
        });

        it("returns the user's existing panel unchanged on a unique violation (lost response retry)", async () => {
            prisma.colorPanel.create.mockRejectedValue(UNIQUE_VIOLATION);
            prisma.colorPanel.findFirst.mockResolvedValue(PANEL);

            const result = await service.create(USER_ID, { id: PANEL_ID, name: NAME, colors: [{ id: SWATCH_ID, name: RED, value: "rgb(230,0,0)" }] });

            expect(result).toBe(PANEL);
            expect(prisma.colorPanel.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: PANEL_ID, userId: USER_ID } }));
            expect(prisma.colorPanel.create).toHaveBeenCalledTimes(1);
            expect(prisma.colorPanel.update).not.toHaveBeenCalled();
            expect(prisma.colorSwatch.createMany).not.toHaveBeenCalled();
        });

        it.each([
            ["the panel id belongs to another user"],
            ["a colour id belongs to another panel"],
        ])("answers 409 id_conflict and writes nothing more when %s", async () => {
            // In both cases the caller owns no panel with this id
            prisma.colorPanel.create.mockRejectedValue(UNIQUE_VIOLATION);
            prisma.colorPanel.findFirst.mockResolvedValue(null);

            const attempt = service.create(USER_ID, { id: PANEL_ID, name: NAME, colors: [{ id: FOREIGN_SWATCH_ID, name: RED, value: "rgb(230,0,0)" }] });

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow("id_conflict");
            expect(prisma.colorPanel.update).not.toHaveBeenCalled();
            expect(prisma.colorSwatch.update).not.toHaveBeenCalled();
        });

        it("rejects two colours with the same id before any write", async () => {
            await expect(service.create(USER_ID, {
                id: PANEL_ID,
                name: NAME,
                colors: [{ id: SWATCH_ID, name: RED, value: "x" }, { id: SWATCH_ID, name: BLUE, value: "y" }],
            })).rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.colorPanel.create).not.toHaveBeenCalled();
        });

        it("rethrows database errors other than a unique violation", async () => {
            const failure = new Error("connection lost");
            prisma.colorPanel.create.mockRejectedValue(failure);

            await expect(service.create(USER_ID, { id: PANEL_ID, name: NAME, colors: [] })).rejects.toBe(failure);
            expect(prisma.colorPanel.findFirst).not.toHaveBeenCalled();
        });

        it("makes the new panel the panel of the given workspace, in the same transaction", async () => {
            prisma.workspace.findFirst.mockResolvedValue({ id: "ws-1" });
            prisma.colorPanel.create.mockResolvedValue(PANEL);

            await service.create(USER_ID, { id: PANEL_ID, name: NAME, colors: [], workspaceId: "ws-1" });

            expect(prisma.workspace.findFirst).toHaveBeenCalledWith({ where: { id: "ws-1", userId: USER_ID }, select: { id: true } });
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.workspace.update).toHaveBeenCalledWith({ where: { id: "ws-1" }, data: { colorPanelId: PANEL_ID } });
        });

        it("throws NotFoundException and creates nothing when the workspace belongs to another user", async () => {
            prisma.workspace.findFirst.mockResolvedValue(null);

            await expect(service.create(USER_ID, { id: PANEL_ID, name: NAME, colors: [], workspaceId: "ws-x" })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.colorPanel.create).not.toHaveBeenCalled();
            expect(prisma.workspace.update).not.toHaveBeenCalled();
        });
    });

    describe("findAll", () => {
        it("only lists the panels of the user", async () => {
            prisma.colorPanel.findMany.mockResolvedValue([PANEL]);

            await expect(service.findAll(USER_ID)).resolves.toEqual([PANEL]);
            expect(prisma.colorPanel.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: USER_ID } }));
        });

        it("never orders by the (encrypted) names: stable id order, the web sorts after decrypting (B28)", async () => {
            prisma.colorPanel.findMany.mockResolvedValue([PANEL]);

            await service.findAll(USER_ID);

            expect(prisma.colorPanel.findMany).toHaveBeenCalledWith(expect.objectContaining({
                include: { colors: { orderBy: { id: "asc" } } },
                orderBy: { id: "asc" },
            }));
        });
    });

    describe("findOne", () => {
        it("looks the panel up by id AND owner", async () => {
            givenPanelIsOwned();

            await expect(service.findOne(USER_ID, PANEL_ID)).resolves.toBe(PANEL);
            expect(prisma.colorPanel.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: PANEL_ID, userId: USER_ID } }));
        });

        it("throws NotFoundException when the panel belongs to another user", async () => {
            givenPanelIsNotOwned();

            await expect(service.findOne(USER_ID, PANEL_ID)).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("update", () => {
        it("renames the panel, creates unknown ids with their id and updates this panel's swatches in one transaction", async () => {
            givenPanelIsOwned();
            prisma.colorSwatch.findMany.mockResolvedValue([{ id: SWATCH_ID, panelId: PANEL_ID }]);

            await service.update(USER_ID, PANEL_ID, {
                name: NAME,
                colors: [
                    { id: SWATCH_ID, name: RED, value: "rgb(150,0,0)" },
                    { id: NEW_SWATCH_ID, name: BLUE, value: "rgb(0,0,230)" },
                ],
            });

            expect(prisma.colorSwatch.findMany).toHaveBeenCalledWith({
                where: { id: { in: [SWATCH_ID, NEW_SWATCH_ID] } },
                select: { id: true, panelId: true },
            });
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.colorPanel.update).toHaveBeenCalledWith({ where: { id: PANEL_ID }, data: { name: NAME } });
            expect(prisma.colorSwatch.createMany).toHaveBeenCalledWith({ data: [{ id: NEW_SWATCH_ID, name: BLUE, value: "rgb(0,0,230)", panelId: PANEL_ID }] });
            expect(prisma.colorSwatch.update).toHaveBeenCalledTimes(1);
            expect(prisma.colorSwatch.update).toHaveBeenCalledWith({ where: { id: SWATCH_ID }, data: { name: RED, value: "rgb(150,0,0)" } });
        });

        it("answers 409 id_conflict when a new colour id is taken by another panel between the check and the insert", async () => {
            givenPanelIsOwned();
            prisma.colorSwatch.findMany.mockResolvedValue([]);
            prisma.colorSwatch.createMany.mockRejectedValue(UNIQUE_VIOLATION);

            const attempt = service.update(USER_ID, PANEL_ID, { colors: [{ id: NEW_SWATCH_ID, name: BLUE, value: "y" }] });

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow("id_conflict");
        });

        it("rejects two colours with the same id before any write", async () => {
            givenPanelIsOwned();

            await expect(service.update(USER_ID, PANEL_ID, {
                colors: [{ id: SWATCH_ID, name: RED, value: "x" }, { id: SWATCH_ID, name: BLUE, value: "y" }],
            })).rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("leaves the name untouched when it is not provided", async () => {
            givenPanelIsOwned();

            await service.update(USER_ID, PANEL_ID, { colors: [] });

            expect(prisma.colorPanel.update).not.toHaveBeenCalled();
        });

        it("throws BadRequestException and writes nothing when a swatch id belongs to another panel", async () => {
            givenPanelIsOwned();
            prisma.colorSwatch.findMany.mockResolvedValue([
                { id: SWATCH_ID, panelId: PANEL_ID },
                { id: FOREIGN_SWATCH_ID, panelId: "another-panel" },
            ]);

            await expect(service.update(USER_ID, PANEL_ID, {
                colors: [
                    { id: SWATCH_ID, name: RED, value: "x" },
                    { id: FOREIGN_SWATCH_ID, name: BLUE, value: "y" },
                ],
            })).rejects.toThrow(BadRequestException);
            expect(prisma.colorSwatch.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: { in: [SWATCH_ID, FOREIGN_SWATCH_ID] } },
            }));
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and writes nothing when the panel belongs to another user", async () => {
            givenPanelIsNotOwned();

            await expect(service.update(USER_ID, PANEL_ID, { name: NAME, colors: [] })).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });
    });

    describe("remove", () => {
        it("deletes the swatches then the panel in one transaction", async () => {
            givenPanelIsOwned();

            await expect(service.remove(USER_ID, PANEL_ID)).resolves.toEqual({ id: PANEL_ID });
            expect(prisma.colorSwatch.deleteMany).toHaveBeenCalledWith({ where: { panelId: PANEL_ID } });
            expect(prisma.colorPanel.delete).toHaveBeenCalledWith({ where: { id: PANEL_ID } });
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        });

        it("throws NotFoundException and deletes nothing when the panel belongs to another user", async () => {
            givenPanelIsNotOwned();

            await expect(service.remove(USER_ID, PANEL_ID)).rejects.toBeInstanceOf(NotFoundException);
            expect(prisma.colorPanel.delete).not.toHaveBeenCalled();
            expect(prisma.colorSwatch.deleteMany).not.toHaveBeenCalled();
        });
    });
});
