import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { CreatePreparationDto, PatchPreparationDto } from "./dto";
import { PreparationsService } from "./preparations.service";

@Controller("workspaces/:workspaceId/preparations")
@UseGuards(JwtAuthGuard)
export class PreparationsController {
    constructor(private readonly service: PreparationsService) { }

    @Post()
    async create(
        @Param("workspaceId") workspaceId: string,
        @Body() dto: CreatePreparationDto,
        @UserId() userId: string,
    ) {
        const prep = await this.service.create(userId, workspaceId, dto);

        return (prep);
    }

    /** Récupère toutes les préparations d’un workspace */
    @Get()
    async list(@Param("workspaceId") workspaceId: string, @UserId() userId: string) {
        return this.service.listByWorkspace(userId, workspaceId);
    }

    @Patch(":preparationId")
    async patch(
        @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
        @Param("preparationId") preparationId: string,
        @Body() dto: PatchPreparationDto,
        @UserId() userId: string,
    ) {
        const patched = await this.service.patch(userId, workspaceId, preparationId, dto);

        return (patched);
    }

    @Delete(":preparationId")
    async remove(
        @Param("workspaceId") workspaceId: string,
        @Param("preparationId") preparationId: string,
        @UserId() userId: string,
    ) {
        return this.service.remove(userId, workspaceId, preparationId);
    }
}
