import { Body, Controller, Get, Param, Patch, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { AddWorkspaceTranslationsDto } from "./dto";
import { VocabularyService } from "./vocabulary.service";

@Controller("workspaces/:workspaceId/vocabulary")
@UseGuards(JwtAuthGuard)
export class WorkspaceVocabularyController {
    constructor(private readonly service: VocabularyService) {}

    // Liste tous les termes attachés au workspace (via WorkspaceVocabularyTerm)
    @Get()
    async listForWorkspace(
        @Param("workspaceId") workspaceId: string,
        @UserId() userId: string,
    ) {
        return this.service.listForWorkspace(userId, workspaceId);
    }

    /** Fills the (encrypted) translations of languages added to the workspace */
    @Patch("translations")
    async addTranslations(
        @Param("workspaceId") workspaceId: string,
        @UserId() userId: string,
        @Body() dto: AddWorkspaceTranslationsDto,
    ) {
        return this.service.addWorkspaceTranslations(userId, workspaceId, dto.terms);
    }
}
