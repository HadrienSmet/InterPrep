import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    UseGuards,
} from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { ColorPanelService } from "./color-panel.service";
import { CreateColorPanelDto, UpdateColorPanelDto } from "./dto";

@Controller("color-panels")
@UseGuards(JwtAuthGuard)
export class ColorPanelController {
    constructor(private readonly colorPanelService: ColorPanelService) { }

    @Post()
    create(@UserId() userId: string, @Body() dto: CreateColorPanelDto) {
        return this.colorPanelService.create(userId, dto);
    }

    @Get()
    findAll(@UserId() userId: string) {
        return this.colorPanelService.findAll(userId);
    }

    @Get(":id")
    findOne(@UserId() userId: string, @Param("id") id: string) {
        return this.colorPanelService.findOne(userId, id);
    }

    @Patch(":id")
    update(
        @UserId() userId: string,
        @Param("id") id: string,
        @Body() dto: UpdateColorPanelDto
    ) {
        return this.colorPanelService.update(userId, id, dto);
    }

    @Delete(":id")
    remove(@UserId() userId: string, @Param("id") id: string) {
        return this.colorPanelService.remove(userId, id);
    }
}
