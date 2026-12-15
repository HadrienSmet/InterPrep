import { Controller, Post, Get, Param, Patch, Delete, Body, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { WorkspaceService } from "./workspace.service";
import { CreateWorkspaceDto, UpdateWorkspaceDto } from "./dto";

@Controller("workspaces")
@UseGuards(JwtAuthGuard)
export class WorkspaceController {
    constructor(private workspaceService: WorkspaceService) { }

    @Post()
    create(@Body() dto: CreateWorkspaceDto, @UserId() userId: string) {
        return this.workspaceService.create(userId, dto);
    }

    @Get()
    findAll(@UserId() userId: string) {
        return this.workspaceService.findAll(userId);
    }

    @Get(":id")
    findOne(@Param("id") id: string, @UserId() userId: string) {
        return this.workspaceService.findOne(userId, id);
    }

    @Patch(":id")
    update(@Param("id") id: string, @Body() dto: UpdateWorkspaceDto, @UserId() userId: string) {
        return this.workspaceService.update(userId, id, dto);
    }

    @Delete(":id")
    remove(@Param("id") id: string, @UserId() userId: string) {
        return this.workspaceService.remove(userId, id);
    }
}
