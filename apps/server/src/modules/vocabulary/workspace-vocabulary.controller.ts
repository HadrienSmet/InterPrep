import { Controller, Get, Param, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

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
}
