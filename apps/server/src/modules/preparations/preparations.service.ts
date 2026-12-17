import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { PrismaService } from "../prisma";
import { PresignService } from "../storage/presign.service";

import { CreatePreparationDto } from "./dto";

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
    assertTitle(dto: CreatePreparationDto) {
        const title = dto.title?.trim();
        if (!title) {
            throw new BadRequestException("title is required");
        }
        return title;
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
        const title = this.assertTitle(dto);
        await this.assertWorkspace(userId, workspaceId);

        try {
            const preparation = await this.prisma.preparation.create({
                data: {
                    title,
                    workspace: { connect: { id: workspaceId } },
                },
                select: {
                    id: true,
                    title: true,
                    workspaceId: true,
                    createdAt: true,
                    updatedAt: true,
                },
            });

            return preparation;
        } catch (err) {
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

    async patch(userId: string, workspaceId: string, preparationId: string, dto: CreatePreparationDto) {
        await this.assertWorkspace(userId, workspaceId);
        await this.assertPreparation(workspaceId, preparationId);

        const title = this.assertTitle(dto);

		const patched = this.prisma.preparation.update({
			where: { id: preparationId },
			data: { title },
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
