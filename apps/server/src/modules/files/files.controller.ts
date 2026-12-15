import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { CreatePdfFileDto, PatchPdfFileDto, PatchPdfFilesDto, UploadChunkDto } from "./dto";
import { FilesService } from "./files.service";

@Controller("preparations/:preparationId/files")
@UseGuards(JwtAuthGuard)
export class FilesController {
	constructor(private readonly service: FilesService) {}

	@Post()
	async create(@Param("preparationId") preparationId: string, @Body() dto: CreatePdfFileDto, @UserId() userId: string) {
		return this.service.create(userId, preparationId, dto);
	}
	@Post(":fileId/actions/chunk")
	async uploadChunk(
		@Param("preparationId") preparationId: string,
		@Param("fileId") fileId: string, 
		@Body() dto: UploadChunkDto,
		@UserId() userId: string,
	) {
		return this.service.receiveChunk(userId, preparationId, fileId, dto);
	}

	@Get()
	async getAll(@Param("preparationId") preparationId: string, @UserId() userId: string) {
		return this.service.getAll(userId, preparationId);
	}
	@Get(":fileId/actions")
	async getActions(
		@Param("preparationId") preparationId: string,
		@Param("fileId") fileId: string,
		@UserId() userId: string,
	) {
		return this.service.getActions(userId, preparationId, fileId);
	}

	@Patch()
	async patch(@Param("preparationId") preparationId: string, @Body() dto: PatchPdfFilesDto, @UserId() userId: string) {
		return this.service.patch(userId, preparationId, dto);
	}

	@Patch(":fileId")
	async patchOne(@Param("preparationId") preparationId: string, @Param("fileId") fileId: string, @Body() dto: PatchPdfFileDto, @UserId() userId: string) {
		return this.service.patchOne(userId, preparationId, fileId, dto);
	}

	@Delete(":fileId")
	async remove(@Param("preparationId") preparationId: string, @Param("fileId") fileId: string, @UserId() userId: string) {
		return this.service.remove(userId, preparationId, fileId);
	}
}
