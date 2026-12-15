import { Injectable, NotFoundException } from "@nestjs/common";

import { PrismaService } from "../prisma";
import { PresignService } from "../storage/presign.service";

import { CreateWorkspaceDto, UpdateWorkspaceDto } from "./dto";

@Injectable()
export class WorkspaceService {
    constructor(
        private prisma: PrismaService,
        private readonly presign: PresignService,
    ) { }

    create(userId: string, dto: CreateWorkspaceDto) {
        return this.prisma.workspace.create({
            data: {
                languages: dto.languages,
                name: dto.name,
                nativeLanguage: dto.nativeLanguage,
                userId,
            },
        });
    }

    findAll(userId: string) {
        return this.prisma.workspace.findMany({
            where: { userId },
        });
    }

    async findOne(userId: string, id: string) {
        const workspace = await this.prisma.workspace.findUnique({ where: { id } });
        if (!workspace || workspace.userId !== userId) {
            throw new NotFoundException();
        }

        return workspace;
    }

    async update(userId: string, id: string, dto: UpdateWorkspaceDto) {
        await this.findOne(userId, id);

        return this.prisma.workspace.update({
            where: { id },
            // Only editable fields: ownership (userId) and the color panel can't be changed here
            data: {
                languages: dto.languages,
                name: dto.name,
                nativeLanguage: dto.nativeLanguage,
            },
        });
    }

    /**
     * Deletes the workspace: preparations, files, occurrences and vocabulary links cascade. In the same transaction,
     * terms left without any workspace link are deleted (A12: they would be unreachable orphans). Then, best effort,
     * the S3 objects of its files (a failure is logged, never thrown).
     */
    async remove(userId: string, id: string) {
        await this.findOne(userId, id);

        const files = await this.prisma.pdfFile.findMany({
            where: { preparation: { workspaceId: id } },
            select: { s3Key: true },
        });

        const deleted = await this.prisma.$transaction(async (tx) => {
            const links = await tx.workspaceVocabularyTerm.findMany({
                where: { workspaceId: id },
                select: { termId: true },
            });
            const workspace = await tx.workspace.delete({ where: { id } });

            const termIds = links.map(({ termId }) => termId);
            if (termIds.length > 0) {
                await tx.vocabularyTerm.deleteMany({
                    where: { id: { in: termIds }, workspaces: { none: {} } },
                });
            }

            return (workspace);
        });

        const s3Keys = [...new Set(files.map(({ s3Key }) => s3Key))];
        if (s3Keys.length > 0) {
            await this.presign.deleteObjects(s3Keys, userId);
        }

        return (deleted);
    }
}
