import { Type } from "class-transformer";
import { IsArray, IsOptional, IsString, ValidateNested } from "class-validator";

// The web client sends the whole panel back (as returned by GET): `id`, `userId` and `colors[].panelId`
// are accepted but never written (the panel id comes from the route, the owner from the token)
export class UpdateColorPanelDto {
    @IsOptional()
    @IsString()
    id?: string;

    @IsOptional()
    @IsString()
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
    @IsOptional()
    @IsString()
    id: string;

    @IsString()
    name!: string;

    @IsOptional()
    @IsString()
    panelId?: string;

    @IsString()
    value!: string;
}
