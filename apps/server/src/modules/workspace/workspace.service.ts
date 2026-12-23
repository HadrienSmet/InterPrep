import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { ID_CONFLICT_ERROR, isUniqueViolation } from "src/common";

import { PrismaService } from "../prisma";
import { PresignService } from "../storage/presign.service";

import { CreateWorkspaceDto, UpdateWorkspaceDto } from "./dto";

@Injectable()
export class WorkspaceService {
    constructor(
        private prisma: PrismaService,
        private readonly presign: PresignService,
    ) { }

    async create(userId: string, dto: CreateWorkspaceDto) {
        if (dto.colorPanelId) {
            await this.assertColorPanelOwned(userId, dto.colorPanelId);
        }

        try {
            return await this.prisma.workspace.create({
                data: {
                    id: dto.id,
                    ...(dto.colorPanelId ? { colorPanelId: dto.colorPanelId } : {}),
                    languages: dto.languages,
                    name: dto.name,
                    nativeLanguage: dto.nativeLanguage,
                    userId,
                },
            });
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;

            // Retry of a create whose response was lost: the row is the caller's, returned unchanged. Any other owner
            // gets the same 409, whoever holds the id
            const existing = await this.prisma.workspace.findUnique({ where: { id: dto.id } });
            if (existing && existing.userId === userId) return existing;

            throw new ConflictException(ID_CONFLICT_ERROR);
        }
    }

    findAll(userId: string) {
        return this.prisma.workspace.findMany({
            where: { userId },
			include: {
				_count: {
					select: {
						preparations: true,
						vocabularyTerms: true,
					},
				},
			},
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
        const existing = await this.findOne(userId, id);

        if (dto.colorPanelId) {
            await this.assertColorPanelOwned(userId, dto.colorPanelId);
        }

        const removedLanguages = dto.languages || dto.nativeLanguage
            ? getRemovedLanguages(existing, dto)
            : [];

        return this.prisma.$transaction(async (tx) => {
            const updated = await tx.workspace.update({
                where: { id },
                // Only editable fields: ownership (userId) can't be changed, the color panel only to one of the user's panels
                data: {
                    colorPanelId: dto.colorPanelId,
                    languages: dto.languages,
                    name: dto.name,
                    nativeLanguage: dto.nativeLanguage,
                },
            });

            if (removedLanguages.length > 0) {
                await removeTranslations(tx, id, removedLanguages);
            }

            return (updated);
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

    /** A workspace may only point to one of the user's own color panels */
    private async assertColorPanelOwned(userId: string, colorPanelId: string) {
        const panel = await this.prisma.colorPanel.findFirst({
            where: { id: colorPanelId, userId },
            select: { id: true },
        });

        if (!panel) throw new NotFoundException("color_panel_not_found");
    }
}

type WorkspaceLanguages = {
    readonly languages?: unknown;
    readonly nativeLanguage?: string;
};

const toLanguagesSet = ({ languages, nativeLanguage }: WorkspaceLanguages) => {
    const output = new Set<string>(
        Array.isArray(languages) ? languages.filter((lang): lang is string => typeof lang === "string") : [],
    );
    if (nativeLanguage) output.add(nativeLanguage);

    return (output);
};

/**
 * Languages (working + native) the workspace had and won't have anymore after the update. Fields missing from the
 * dto keep their current value.
 */
export const getRemovedLanguages = (existing: WorkspaceLanguages, dto: WorkspaceLanguages) => {
    const previous = toLanguagesSet(existing);
    const next = toLanguagesSet({
        languages: dto.languages ?? existing.languages,
        nativeLanguage: dto.nativeLanguage ?? existing.nativeLanguage,
    });

    return ([...previous].filter((lang) => !next.has(lang)));
};

/**
 * Removes the translations of languages the workspace no longer uses. Locale keys are in clear (only values are
 * encrypted), so this works on encrypted maps. Terms also linked to another workspace are left untouched: that
 * workspace may still use the language.
 */
const removeTranslations = async (tx: Prisma.TransactionClient, workspaceId: string, removedLanguages: Array<string>) => {
    const terms = await tx.vocabularyTerm.findMany({
        where: { workspaces: { some: { workspaceId }, every: { workspaceId } } },
        select: { id: true, translations: true },
    });

    for (const term of terms) {
        const translations = term.translations;
        if (!translations || typeof translations !== "object" || Array.isArray(translations)) continue;

        const kept = Object.fromEntries(
            Object.entries(translations).filter(([lang]) => !removedLanguages.includes(lang)),
        );
        if (Object.keys(kept).length === Object.keys(translations).length) continue;

        await tx.vocabularyTerm.update({
            where: { id: term.id },
            data: { translations: kept },
        });
    }
};
