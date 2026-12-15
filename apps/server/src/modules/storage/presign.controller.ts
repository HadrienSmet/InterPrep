import { BadRequestException, Body, Controller, Delete, Post, Query, Get, UseGuards } from "@nestjs/common";
import { IsIn, IsNotEmpty, IsString } from "class-validator";

import { JwtAuthGuard, UserId } from "src/common";

import { PresignService } from "./presign.service";

const PDF_CONTENT_TYPE = "application/pdf";

class PresignPutDto {
    @IsString()
    @IsNotEmpty()
    fileName!: string;

    @IsIn([PDF_CONTENT_TYPE])
    contentType!: string;
}

@Controller("uploads")
@UseGuards(JwtAuthGuard)
export class PresignController {
    constructor(private readonly presign: PresignService) { }

    @Post("presign-put-pdf")
    async presignPut(@Body() body: PresignPutDto, @UserId() userId: string) {
        if (body.contentType !== PDF_CONTENT_TYPE) {
            throw new BadRequestException("Invalid content type");
        }

        return this.presign.presignPutPdf({
            fileName: body.fileName,
            contentType: body.contentType,
            tenantId: userId,
        });
    }

    @Get("presign-get")
    async presignGet(@Query("key") key: string, @UserId() userId: string) {
        return this.presign.presignGet({ key, userId });
    }

    /** B25: removes an uploaded PDF whose file row could not be created (own prefix, unreferenced only) */
    @Delete("object")
    async deleteUnreferencedObject(@Query("key") key: string | undefined, @UserId() userId: string) {
        if (!key) {
            throw new BadRequestException("key is required");
        }

        return this.presign.deleteUnreferencedObject(key, userId);
    }
}
