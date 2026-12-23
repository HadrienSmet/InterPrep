import { Type } from "class-transformer";
import { IsArray, IsOptional, IsString, ValidateNested } from "class-validator";

import { IsClientId, IsEncryptedValue } from "src/common";

// The web client sends the whole panel back (as returned by GET): `id`, `userId` and `colors[].panelId`
// are accepted but never written (the panel id comes from the route, the owner from the token)
export class UpdateColorPanelDto {
    @IsOptional()
    @IsString()
    id?: string;

    @IsOptional()
    @IsEncryptedValue()
    name?: string;

    @IsOptional()
    @IsString()
    userId?: string;

    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ColorUpdate)
    colors!: ColorUpdate[]; // Only used to update!
}

class ColorUpdate {
    /** Id of a colour of this panel (updated) or a new browser-generated id (created with it) */
    @IsClientId()
    id!: string;

    @IsEncryptedValue()
    name!: string;

    @IsOptional()
    @IsString()
    panelId?: string;

    @IsString()
    value!: string;
}
