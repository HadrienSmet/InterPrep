import { Injectable, NotFoundException, BadRequestException, ConflictException } from "@nestjs/common";
import { Prisma, VocabularyTerm } from "@prisma/client";

import { ID_CONFLICT_ERROR, isEncryptedEnvelope, isUniqueViolation, retryOnP1017 } from "src/common";

import { PrismaService } from "../prisma";

import { TermTranslationsDto, UpsertVocabularyTermDto } from "./dto";

type SlimTerm =
    & Pick<VocabularyTerm, "id" | "translations" | "colorJson" | "createdAt" | "updatedAt">
    & {
        readonly workspaceId: string;
        readonly preparationId: string;
    };
type TermOccurrence = {
    readonly filePath: string;
    readonly language: string;
    readonly pageIndex: number;
    readonly pdfFileId: string;
    readonly text: string;
};
type TermItem = {
    id: string;
    clientId: string | null;
    colorJson: Prisma.JsonValue;
    translations: Prisma.JsonValue;
    occurrences: Array<TermOccurrence>;
};

const OCCURRENCE_SELECT = {
    filePath: true,
    language: true,
    pageIndex: true,
    pdfFileId: true,
    text: true,
} as const;
// Oldest first, so `occurrence` (the first one) is stable across calls
const OCCURRENCE_ORDER = [{ createdAt: "asc" }, { id: "asc" }] as const satisfies Array<Prisma.VocabularyOccurrenceOrderByWithRelationInput>;

@Injectable()
export class VocabularyService {
    constructor(private readonly prisma: PrismaService) { }

    /** `occurrence` (first one) is kept for backward compatibility; `occurrences` lists all of them */
    private formatTerm(term: TermItem) {
        const occurrences = term.occurrences ?? [];

        return {
            id: term.id,
            clientId: term.clientId,
            occurrence: occurrences[0],
            occurrences,
            color: term.colorJson,
            translations: term.translations,
        };
    };
    /** Throws 404 unless every given pdf file belongs to the preparation (same check as FilesService.assertFiles) */
    private async assertPdfFilesInPreparation(preparationId: string, pdfFileIds: Array<string>) {
        const uniqueIds = [...new Set(pdfFileIds)];
        if (uniqueIds.length === 0) return;

        const count = await this.prisma.pdfFile.count({
            where: { id: { in: uniqueIds }, preparationId },
        });
        if (count !== uniqueIds.length) {
            throw new NotFoundException("PdfFile not found");
        }
    }
    /** Throws 404 when the workspace does not exist or is not owned by the user */
    private async assertWorkspace(userId: string, workspaceId: string) {
        const workspace = await this.prisma.workspace.findFirst({
            where: { id: workspaceId, userId },
            select: { id: true },
        });

        if (!workspace) throw new NotFoundException(`Workspace ${workspaceId} not found`);
    }
    /** Vérifie que le workspace & la preparation existent, sont cohérents et appartiennent à l'utilisateur */
    private async assertWorkspaceAndPreparation(userId: string, workspaceId: string, preparationId: string) {
        const prep = await this.prisma.preparation.findUnique({
            where: { id: preparationId },
            select: { id: true, workspaceId: true, workspace: { select: { userId: true } } },
        });

        if (!prep || prep.workspace.userId !== userId) throw new NotFoundException(`Preparation ${preparationId} not found`);
        if (prep.workspaceId !== workspaceId) {
            throw new BadRequestException(`Preparation ${preparationId} does not belong to workspace ${workspaceId}`);
        }
    }

    /** Liste des termes liés à une préparation */
    async listForPreparation(userId: string, workspaceId: string, preparationId: string) {
        await this.assertWorkspaceAndPreparation(userId, workspaceId, preparationId);

        const rows = await this.prisma.preparationVocabularyTerm.findMany({
            where: { preparationId },
            include: {
                term: {
                    select: {
                        id: true,
                        clientId: true,
                        colorJson: true,
                        translations: true,
                        createdAt: false,
                        updatedAt: false,
                        occurrences: {
                            select: OCCURRENCE_SELECT,
                            orderBy: [...OCCURRENCE_ORDER],
                        },
                    },
                },
            },
            orderBy: { termId: "asc" },
        });

        return rows.map(({ term }) => this.formatTerm(term));
    }
    async listForWorkspace(userId: string, workspaceId: string) {
        await this.assertWorkspace(userId, workspaceId);

        // tous les terms liés au workspace
        const terms = await this.prisma.vocabularyTerm.findMany({
            where: {
                workspaces: {
                    some: { workspaceId },
                },
            },
            select: {
                clientId: true,
                colorJson: true,
                createdAt: true,
                id: true,
                occurrences: {
                    select: OCCURRENCE_SELECT,
                    orderBy: [...OCCURRENCE_ORDER],
                },
                translations: true,
                updatedAt: true,
            },
            orderBy: { createdAt: "desc" },
        });

        return terms.map(term => this.formatTerm(term));
    }

    /**
     * Fills the translations of languages added to a workspace (the web app translates and encrypts them, the server
     * can't: translations are encrypted). Only languages of the workspace, only encrypted values, only terms of the
     * workspace, and a translation that already has a value is never overwritten. Each term is written with a
     * compare-and-swap on the map read (a concurrent change makes it `skipped`, never lost).
     */
    async addWorkspaceTranslations(userId: string, workspaceId: string, items: Array<TermTranslationsDto>) {
        const workspace = await this.prisma.workspace.findFirst({
            where: { id: workspaceId, userId },
            select: { languages: true, nativeLanguage: true },
        });
        if (!workspace) throw new NotFoundException(`Workspace ${workspaceId} not found`);

        const workspaceLanguages = new Set<string>([
            ...(Array.isArray(workspace.languages) ? workspace.languages.filter((lang): lang is string => typeof lang === "string") : []),
            workspace.nativeLanguage,
        ]);
        for (const item of items) {
            for (const [lang, value] of Object.entries(item.translations)) {
                if (!workspaceLanguages.has(lang)) {
                    throw new BadRequestException(`term ${item.id}: "${lang}" is not a language of the workspace`);
                }
                if (!isEncryptedEnvelope(value)) {
                    throw new BadRequestException(`term ${item.id}: translation "${lang}" must be encrypted`);
                }
            }
        }

        const counts = { updated: 0, skipped: 0 };
        for (const item of items) {
            const term = await this.prisma.vocabularyTerm.findFirst({
                where: { id: item.id, workspaces: { some: { workspaceId } } },
                select: { translations: true },
            });
            const current = term?.translations;
            if (!current || typeof current !== "object" || Array.isArray(current)) {
                counts.skipped += 1;
                continue;
            }

            const added = Object.entries(item.translations).filter(([lang]) => !current[lang]);
            if (added.length === 0) {
                counts.skipped += 1;
                continue;
            }

            const { count } = await retryOnP1017(() => this.prisma.vocabularyTerm.updateMany({
                where: {
                    id: item.id,
                    // jsonb equality: the map must still be the one read above
                    translations: { equals: current },
                    workspaces: { some: { workspaceId } },
                },
                data: { translations: { ...current, ...Object.fromEntries(added) } },
            }));
            if (count > 0) {
                counts.updated += 1;
            } else {
                counts.skipped += 1;
            }
        }

        return (counts);
    }

    /** Création unitaire: crée OU relie un terme puis l"attache à la préparation + au workspace */
    async createOne(userId: string, workspaceId: string, preparationId: string, dto: UpsertVocabularyTermDto): Promise<SlimTerm> {
        await this.assertWorkspaceAndPreparation(userId, workspaceId, preparationId);

        if (Object.keys(dto.translations).length === 0) throw new BadRequestException("translations must not be empty");

        return this.prisma.$transaction(async (tx) => {
            // 1) Créer ou récupérer le term
            const term = await upsertTerm(tx, dto, workspaceId);

            // 2) Lier au workspace (idempotent)
            await tx.workspaceVocabularyTerm.upsert({
                where: {
                    workspaceId_termId: { workspaceId, termId: term.id },
                },
                update: {},
                create: { workspaceId, termId: term.id },
            });

            // 3) Lier à la préparation (idempotent)
            await tx.preparationVocabularyTerm.upsert({
                where: {
                    preparationId_termId: { preparationId, termId: term.id },
                },
                update: {},
                create: { preparationId, termId: term.id },
            });

            // 4) Retour "slim"
            const refreshed = await tx.vocabularyTerm.findUniqueOrThrow({
                where: { id: term.id },
                select: { id: true, translations: true, colorJson: true, createdAt: true, updatedAt: true },
            });

            return {
                ...refreshed,
                workspaceId,
                preparationId,
            };
        });
    }

    /** Création/MAJ bulk atomique */
    async upsertBulk(
        userId: string,
        workspaceId: string,
        preparationId: string,
        items: UpsertVocabularyTermDto[],
    ): Promise<SlimTerm[]> {
        await retryOnP1017(() => this.assertWorkspaceAndPreparation(userId, workspaceId, preparationId));

        // dédoublonner côté payload (par termId si présent, sinon par signature de translations)
        const deduped = dedupePayload(items);

        if (deduped.length === 0) throw new BadRequestException("terms must not be empty");

        // Occurrences may only point to files of this preparation
        const occurrenceFileIds = deduped.flatMap((item) => (item.occurrence ? [item.occurrence.pdfFileId] : []));
        await retryOnP1017(() => this.assertPdfFilesInPreparation(preparationId, occurrenceFileIds));

        return this.prisma.$transaction(async (tx) => {
            const results: SlimTerm[] = [];

            for (const item of deduped) {
                if (Object.keys(item.translations).length === 0) {
                    throw new BadRequestException("Each term must have at least one translation");
                }

                const term = await upsertTerm(tx, item, workspaceId);

                // 4) Lier les occurrences (fichier + page)
                if (item.occurrence) {
                    const occurrence = item.occurrence;
                    await tx.vocabularyOccurrence.upsert({
                        where: {
                            // clé composite si tu veux éviter les doublons
                            pdfFileId_pageIndex_termId: {
                                pdfFileId: occurrence.pdfFileId,
                                pageIndex: occurrence.pageIndex,
                                termId: term.id,
                            },
                        },
                        update: {
                            filePath: occurrence.filePath,
                            language: occurrence.language,
                            text: occurrence.text,
                        },
                        create: {
                            filePath: occurrence.filePath,
							language: occurrence.language,
                            pageIndex: occurrence.pageIndex,
                            pdfFileId: occurrence.pdfFileId,
                            termId: term.id,
                            text: occurrence.text,
                        },
                    });
                }

                await tx.workspaceVocabularyTerm.upsert({
                    where: { workspaceId_termId: { workspaceId, termId: term.id } },
                    update: {},
                    create: { workspaceId, termId: term.id },
                });

                await tx.preparationVocabularyTerm.upsert({
                    where: { preparationId_termId: { preparationId, termId: term.id } },
                    update: {},
                    create: { preparationId, termId: term.id },
                });

                const refreshed = await tx.vocabularyTerm.findUniqueOrThrow({
                    where: { id: term.id },
                    select: { id: true, translations: true, colorJson: true, createdAt: true, updatedAt: true },
                });

                results.push({ ...refreshed, workspaceId, preparationId });
            }

            return results;
        }, { timeout: 120_000 });
    }

    /** Détache un terme d’une préparation (sans supprimer le terme global) */
    async detachFromPreparation(userId: string, workspaceId: string, preparationId: string, termId: string) {
        await this.assertWorkspaceAndPreparation(userId, workspaceId, preparationId);

        try {
            await this.prisma.preparationVocabularyTerm.delete({
                where: { preparationId_termId: { preparationId, termId } },
            });
        } catch (err) {
            // P2025 = record to delete does not exist: the term is not linked to this preparation
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
                throw new NotFoundException(`VocabularyTerm ${termId} not found in preparation ${preparationId}`);
            }
            throw err;
        }

        return { ok: true };
    }
}

/** Helpers **/

function signatureFromItem(item: UpsertVocabularyTermDto): string | null {
    if (item.id) return `id:${item.id}`;
    if (item.clientId) return `client:${item.clientId}`;
    if (Object.keys(item.translations).length === 0) return null;
	
    return `t:${Object.values(item.translations).join("|")}|c:${JSON.stringify(item.colorJson ?? {})}`;
}

function dedupePayload(items: UpsertVocabularyTermDto[]): UpsertVocabularyTermDto[] {
    const seen = new Set<string>();
    const out: UpsertVocabularyTermDto[] = [];
    for (const it of items) {
        const sig = signatureFromItem(it);
        if (!sig) continue;
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push(it);
    }
    return out;
}

/** Upsert "terme" lui-même (hors liens) */
async function upsertTerm(
    tx: Prisma.TransactionClient,
    dto: UpsertVocabularyTermDto,
    workspaceId: string,
) {
    // Si un termId est fourni on considère que c’est ce terme que l’on met à jour (pas d’unicité sur translations globalement)
    if ("id" in dto && dto.id) {
        // Only terms already attached to this (owned) workspace can be updated
        const link = await tx.workspaceVocabularyTerm.findUnique({
            where: { workspaceId_termId: { workspaceId, termId: dto.id } },
            select: { termId: true },
        });
        if (!link) throw new NotFoundException(`VocabularyTerm ${dto.id} not found`);

        // Update minimal (ou no-op)
        return tx.vocabularyTerm.update({
            where: { id: dto.id },
            data: {
                colorJson: dto.colorJson,
                translations: dto.translations,
            },
        }).catch((err) => {
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
                throw new NotFoundException(`VocabularyTerm ${dto.id} not found`);
            }
            throw err;
        });
    }

    // Idempotent creation (B22): a term already created with this client id in this workspace (retry after a lost
    // response) is updated instead of being created twice
    if (dto.clientId) {
        const existing = await tx.vocabularyTerm.findFirst({
            where: { clientId: dto.clientId, workspaces: { some: { workspaceId } } },
            select: { id: true },
        });
        if (existing) {
            return tx.vocabularyTerm.update({
                where: { id: existing.id },
                data: {
                    colorJson: dto.colorJson,
                    translations: dto.translations,
                },
            });
        }
    }

    // A new term always comes with a client id (checked by the DTO); the id is the client id so the client can bind
    // its ciphertexts to the row before it exists
    if (!dto.clientId) throw new BadRequestException("clientId is required for a new term");

    return tx.vocabularyTerm.create({
        data: {
            clientId: dto.clientId,
            colorJson: dto.colorJson,
            id: dto.clientId,
            translations: dto.translations,
        },
    }).catch((err) => {
        // The id is already taken by a term of another workspace
        if (isUniqueViolation(err)) throw new ConflictException(ID_CONFLICT_ERROR);
        throw err;
    });
}
