import {
    Injectable,
    NotFoundException,
    BadRequestException,
    ConflictException,
} from "@nestjs/common";

import { ID_CONFLICT_ERROR, isUniqueViolation } from "src/common";

import { PrismaService } from "../prisma";

import { CreateColorPanelDto, UpdateColorPanelDto } from "./dto";

/**
 * Names are encrypted client-side (`enc:v2:` envelopes, random IV): ordering by them is meaningless (B28). Rows are
 * returned in a stable id order (the models have no createdAt) and the web sorts by decrypted name.
 */
@Injectable()
export class ColorPanelService {
    constructor(private prisma: PrismaService) { }

    private async getOwnedPanelOrThrow(userId: string, id: string) {
        const panel = await this.prisma.colorPanel.findFirst({
            where: { id, userId },
            include: { colors: { orderBy: { id: "asc" } } },
        });

        if (!panel) throw new NotFoundException();

        return (panel);
    }

    /**
     * Creates the panel and, when `workspaceId` is given (it must belong to the user), makes it the panel of that
     * workspace in the same transaction. Panel and colours are created with the browser-generated ids.
     */
    async create(userId: string, dto: CreateColorPanelDto) {
        const { workspaceId } = dto;

        assertNoDuplicateColorIds(dto.colors);

        if (workspaceId) {
            const workspace = await this.prisma.workspace.findFirst({
                where: { id: workspaceId, userId },
                select: { id: true },
            });

            if (!workspace) throw new NotFoundException("Workspace not found");
        }

        try {
            const panel = await this.prisma.$transaction(async (tx) => {
                const createdPanel = await tx.colorPanel.create({
                    data: {
                        id: dto.id,
                        name: dto.name,
                        userId,
                        colors: {
                            create: dto.colors.map(c => ({
                                id: c.id,
                                name: c.name,
                                value: c.value,
                            })),
                        },
                    },
                    include: { colors: { orderBy: { id: "asc" } } },
                });

                if (workspaceId) {
                    await tx.workspace.update({
                        where: { id: workspaceId },
                        data: { colorPanelId: createdPanel.id },
                    });
                }

                return (createdPanel);
            });

            return (panel);
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;

            // The panel and its colours are created atomically: if the caller already owns a panel with this id, it is
            // the result of a create whose response was lost → returned unchanged. A taken panel id (other owner) or
            // colour id (other panel) gets the same 409
            const existing = await this.prisma.colorPanel.findFirst({
                where: { id: dto.id, userId },
                include: { colors: { orderBy: { id: "asc" } } },
            });
            if (existing) return (existing);

            throw new ConflictException(ID_CONFLICT_ERROR);
        }
    }

    async findAll(userId: string) {
        const panels = await this.prisma.colorPanel.findMany({
            where: { userId },
            orderBy: { id: "asc" },
            include: { colors: { orderBy: { id: "asc" } } },
        });

        return (panels);
    }

    async findOne(userId: string, id: string) {
        return (this.getOwnedPanelOrThrow(userId, id));
    }

    async update(userId: string, id: string, dto: UpdateColorPanelDto) {
        // 1) Checks the ownership + retrieving existing
        const panel = await this.getOwnedPanelOrThrow(userId, id);

        const colors = dto.colors ?? [];
        assertNoDuplicateColorIds(colors);

        // 2) Splits colors: an id of this panel → update, an id that exists nowhere → create with it.
        // Security => an id of another panel (the user's or not) is refused
        const ids = colors.map(c => c.id);
        const existingSwatches = ids.length > 0
            ? await this.prisma.colorSwatch.findMany({
                where: { id: { in: ids } },
                select: { id: true, panelId: true },
            })
            : [];
        const notOwned = existingSwatches.filter(swatch => swatch.panelId !== panel.id).map(swatch => swatch.id);
        if (notOwned.length) {
            throw new BadRequestException(
                `Some color ids do not belong to this panel: ${notOwned.join(", ")}`
            );
        }
        const existingIds = new Set(existingSwatches.map(swatch => swatch.id));
        const toCreate = colors.filter(c => !existingIds.has(c.id));
        const toUpdate = colors.filter(c => existingIds.has(c.id));

        // 3) Transaction : updating name + creations + updates
        await this.prisma.$transaction(async tx => {
            if (typeof dto.name !== "undefined") {
                await tx.colorPanel.update({
                    where: { id: panel.id },
                    data: { name: dto.name },
                });
            }

            if (toCreate.length > 0) {
                await tx.colorSwatch.createMany({
                    data: toCreate.map(c => ({
                        id: c.id,
                        name: c.name,
                        value: c.value,
                        panelId: panel.id,
                    })),
                });
            }

            for (const c of toUpdate) {
                await tx.colorSwatch.update({
                    where: { id: c.id },
                    data: {
                        name: c.name,
                        value: c.value,
                    },
                });
            }
        }).catch((error: unknown) => {
            // A new colour id taken by another panel between the check above and the insert
            if (isUniqueViolation(error)) throw new ConflictException(ID_CONFLICT_ERROR);
            throw error;
        });

        // 4) Returns updated state
        const updated = await this.prisma.colorPanel.findFirst({
            where: { id, userId },
            include: { colors: { orderBy: { id: "asc" } } },
        });
        if (!updated) throw new NotFoundException(); // Just for safety

        return (updated);
    }

    async remove(userId: string, id: string) {
        // Checking ownership
        await this.getOwnedPanelOrThrow(userId, id);

        // Removing color swatches first
        await this.prisma.$transaction([
            this.prisma.colorSwatch.deleteMany({ where: { panelId: id } }),
            this.prisma.colorPanel.delete({ where: { id } }),
        ]);

        return ({ id });
    }
}

type IdentifiedColor = {
    readonly id: string;
};

/** Two colours of one request with the same id would collide with each other: refused before any write */
const assertNoDuplicateColorIds = (colors: Array<IdentifiedColor>) => {
    const ids = colors.map((color) => color.id);
    if (new Set(ids).size !== ids.length) {
        throw new BadRequestException("duplicate_color_id");
    }
};
