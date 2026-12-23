import { OmitType, PartialType } from "@nestjs/mapped-types";
import { IsOptional, IsString } from "class-validator";

import { CreateWorkspaceDto } from "./workspace-create.dto";

export class UpdateWorkspaceDto extends PartialType(OmitType(CreateWorkspaceDto, ["id"] as const)) {
    // The web client sends the whole workspace back: these read-only fields are accepted but never written
    @IsOptional()
    @IsString()
    id?: string;

    @IsOptional()
    @IsString()
    userId?: string;
}
