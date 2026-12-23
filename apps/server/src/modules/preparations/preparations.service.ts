import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { ID_CONFLICT_ERROR, isUniqueViolation } from "src/common";

import { PrismaService } from "../prisma";
import { PresignService } from "../storage/presign.service";

import { CreatePreparationDto, PatchPreparationDto } from "./dto";

const CREATED_PREPARATION_SELECT = {
    id: true,
    title: true,
    workspaceId: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.PreparationSelect;

@Injectable()
export class PreparationsService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly presign: PresignService,
    ) { }
    async assertPreparation(workspaceId: string, preparationId: string) {
        const preparation = await this.prisma.preparation.findFirst({
            where: { id: preparationId, workspaceId },
            select: { id: true },
        });
        if (!preparation) {
            throw new NotFoundException(`Preparation ${preparationId} not found`);
        }
    }
    /** Throws 404 when the workspace does not exist or is not owned by the user */
    async assertWorkspace(userId: string, workspaceId: string) {
        const workspace = await this.prisma.workspace.findFirst({
            where: { id: workspaceId, userId },
            select: { id: true },
        });

        if (!workspace) {
            throw new NotFoundException(`Workspace ${workspaceId} not found`);
        }
    }
    async create(userId: string, workspaceId: string, dto: CreatePreparationDto) {
        await this.assertWorkspace(userId, workspaceId);

        try {
            const preparation = await this.prisma.preparation.create({
                data: {
                    id: dto.id,
                    title: dto.title,
                    workspace: { connect: { id: workspaceId } },
                },
                select: CREATED_PREPARATION_SELECT,
            });

            return preparation;
        } catch (err) {
            if (isUniqueViolation(err)) {
                // Retry of a create whose response was lost: same (owned) workspace → the row, unchanged. A preparation
                // of another workspace, the caller's own included, gets the same 409 as someone else's
                const existing = await this.prisma.preparation.findUnique({
                    where: { id: dto.id },
                    select: CREATED_PREPARATION_SELECT,
                });
                if (existing && existing.workspaceId === workspaceId) {
                    return existing;
                }
                throw new ConflictException(ID_CONFLICT_ERROR);
            }
            // Sécurise le retour d’erreurs Prisma pour ne pas exposer de détails
            if (err instanceof Prisma.PrismaClientKnownRequestError) {
                // P2003 = violation de contrainte FK (au cas où on retire la vérif ci-dessus)
                if (err.code === "P2003") {
                    throw new NotFoundException(`Workspace ${workspaceId} not found`);
                }
            }
            throw err;
        }
    }

    /** Retourne toutes les préparations d’un workspace */
    async listByWorkspace(userId: string, workspaceId: string) {
        await this.assertWorkspace(userId, workspaceId);

        // Récupère les préparations
        const preparations = await this.prisma.preparation.findMany({
            where: { workspaceId },
            orderBy: { createdAt: "desc" },
            select: {
                id: true,
                title: true,
                createdAt: true,
                updatedAt: true,
                // optionnel: renvoyer un comptage ou aperçu
                _count: {
                    select: {
                        pdfFiles: true,
                        vocabularyTerms: true,
                    },
                },
            },
        });

        return preparations;
    }

    async patch(userId: string, workspaceId: string, preparationId: string, dto: PatchPreparationDto) {
        await this.assertWorkspace(userId, workspaceId);
        await this.assertPreparation(workspaceId, preparationId);

		const patched = this.prisma.preparation.update({
			where: { id: preparationId },
			data: { title: dto.title },
			select: {
				id: true,
				title: true,
				workspaceId: true,
			},
		});

		return (patched);
    }

    /**
     * Deletes a preparation: its files, their occurrences and its vocabulary links cascade (the terms stay in the
     * workspace dictionary). Then, best effort, the S3 objects of its files: a failure is logged, never thrown.
     */
    async remove(userId: string, workspaceId: string, preparationId: string) {
        await this.assertWorkspace(userId, workspaceId);
        await this.assertPreparation(workspaceId, preparationId);

        const files = await this.prisma.pdfFile.findMany({
            where: { preparationId },
            select: { s3Key: true },
        });

        await this.prisma.preparation.delete({ where: { id: preparationId } });

        const s3Keys = [...new Set(files.map(({ s3Key }) => s3Key))];
        if (s3Keys.length > 0) {
            // Objects still referenced by another row (s3Key is client-provided) are kept
            const stillReferenced = await this.prisma.pdfFile.findMany({
                where: { s3Key: { in: s3Keys } },
                select: { s3Key: true },
            });
            const referencedKeys = new Set(stillReferenced.map(({ s3Key }) => s3Key));
            await this.presign.deleteObjects(s3Keys.filter((key) => !referencedKeys.has(key)), userId);
        }

        return ({ id: preparationId });
    }
}
