import { BadRequestException, NotFoundException } from "@nestjs/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { ColorPanelService } from "./color-panel.service";

const USER_ID = "user-1";
const PANEL_ID = "panel-1";
const PANEL = { id: PANEL_ID, name: "Default", userId: USER_ID, colors: [{ id: "swatch-1", name: "Red", value: "rgb(230,0,0)" }] };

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
        it("creates the panel and its swatches for the user", async () => {
            prisma.colorPanel.create.mockResolvedValue(PANEL);

            await service.create(USER_ID, { name: "Default", colors: [{ name: "Red", value: "rgb(230,0,0)" }] });

            expect(prisma.colorPanel.create).toHaveBeenCalledWith(expect.objectContaining({
                data: { name: "Default", userId: USER_ID, colors: { create: [{ name: "Red", value: "rgb(230,0,0)" }] } },
            }));
            expect(prisma.workspace.update).not.toHaveBeenCalled();
        });

        it("makes the new panel the panel of the given workspace, in the same transaction", async () => {
            prisma.workspace.findFirst.mockResolvedValue({ id: "ws-1" });
            prisma.colorPanel.create.mockResolvedValue(PANEL);

            await service.create(USER_ID, { name: "Default", colors: [], workspaceId: "ws-1" });

            expect(prisma.workspace.findFirst).toHaveBeenCalledWith({ where: { id: "ws-1", userId: USER_ID }, select: { id: true } });
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.workspace.update).toHaveBeenCalledWith({ where: { id: "ws-1" }, data: { colorPanelId: PANEL_ID } });
        });

        it("throws NotFoundException and creates nothing when the workspace belongs to another user", async () => {
            prisma.workspace.findFirst.mockResolvedValue(null);

            await expect(service.create(USER_ID, { name: "Default", colors: [], workspaceId: "ws-x" })).rejects.toBeInstanceOf(NotFoundException);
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
        it("renames the panel, creates new swatches and updates existing ones in one transaction", async () => {
            givenPanelIsOwned();
            prisma.colorSwatch.findMany.mockResolvedValue([{ id: "swatch-1" }]);

            await service.update(USER_ID, PANEL_ID, {
                name: "Renamed",
                colors: [
                    { id: "swatch-1", name: "Dark red", value: "rgb(150,0,0)" },
                    { name: "Blue", value: "rgb(0,0,230)" } as never,
                ],
            });

            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.colorPanel.update).toHaveBeenCalledWith({ where: { id: PANEL_ID }, data: { name: "Renamed" } });
            expect(prisma.colorSwatch.createMany).toHaveBeenCalledWith({ data: [{ name: "Blue", value: "rgb(0,0,230)", panelId: PANEL_ID }] });
            expect(prisma.colorSwatch.update).toHaveBeenCalledWith({ where: { id: "swatch-1" }, data: { name: "Dark red", value: "rgb(150,0,0)" } });
        });

        it("leaves the name untouched when it is not provided", async () => {
            givenPanelIsOwned();

            await service.update(USER_ID, PANEL_ID, { colors: [] });

            expect(prisma.colorPanel.update).not.toHaveBeenCalled();
        });

        it("throws BadRequestException and writes nothing when a swatch id belongs to another panel", async () => {
            givenPanelIsOwned();
            prisma.colorSwatch.findMany.mockResolvedValue([{ id: "swatch-1" }]);

            await expect(service.update(USER_ID, PANEL_ID, {
                colors: [
                    { id: "swatch-1", name: "Red", value: "x" },
                    { id: "foreign-swatch", name: "Stolen", value: "y" },
                ],
            })).rejects.toThrow(BadRequestException);
            expect(prisma.colorSwatch.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: { in: ["swatch-1", "foreign-swatch"] }, panelId: PANEL_ID },
            }));
            expect(prisma.$transaction).not.toHaveBeenCalled();
        });

        it("throws NotFoundException and writes nothing when the panel belongs to another user", async () => {
            givenPanelIsNotOwned();

            await expect(service.update(USER_ID, PANEL_ID, { name: "x", colors: [] })).rejects.toBeInstanceOf(NotFoundException);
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
