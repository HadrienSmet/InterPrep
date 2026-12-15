import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { UpsertVocabularyBulkDto, UpsertVocabularyTermDto } from "./dto";
import { VocabularyService } from "./vocabulary.service";

@Controller("workspaces/:workspaceId/preparations/:preparationId/vocabulary")
@UseGuards(JwtAuthGuard)
export class PreparationVocabularyController {
	constructor(private readonly service: VocabularyService) {}

	@Get()
	async list(
		@Param("workspaceId") workspaceId: string,
		@Param("preparationId") preparationId: string,
		@UserId() userId: string,
	) {
		return this.service.listForPreparation(userId, workspaceId, preparationId);
	}

	// Création/MAJ unitaire + attachements
	@Post()
	async createOne(
		@Param("workspaceId") workspaceId: string,
		@Param("preparationId") preparationId: string,
		@Body() dto: UpsertVocabularyTermDto, // autorise aussi termId pour MAJ
		@UserId() userId: string,
	) {
		return this.service.createOne(userId, workspaceId, preparationId, dto);
	}

	// Bulk (transaction atomique)
	@Post("bulk")
	async upsertBulk(
		@Param("workspaceId") workspaceId: string,
		@Param("preparationId") preparationId: string,
		@Body() dto: UpsertVocabularyBulkDto,
		@UserId() userId: string,
	) {
		return this.service.upsertBulk(userId, workspaceId, preparationId, dto.terms);
	}

	// Détacher un terme de la préparation (sans supprimer globalement)
	@Delete(":termId")
	async detach(
		@Param("workspaceId") workspaceId: string,
		@Param("preparationId") preparationId: string,
		@Param("termId") termId: string,
		@UserId() userId: string,
	) {
		return this.service.detachFromPreparation(userId, workspaceId, preparationId, termId);
	}
}
