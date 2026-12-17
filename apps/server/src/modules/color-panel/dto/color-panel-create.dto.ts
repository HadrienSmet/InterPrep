import { Type } from "class-transformer";
import { IsString, IsNotEmpty, IsArray, IsOptional, ValidateNested } from "class-validator";

export class CreateColorPanelDto {
    @IsString() 
	@IsNotEmpty()
    name!: string;

    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ColorInput)
    colors!: ColorInput[];

    /** Workspace (of the user) that will use the new panel */
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    workspaceId?: string;
}

class ColorInput {
    @IsString() 
	@IsNotEmpty()
    name!: string;

    @IsString() 
	@IsNotEmpty()
    value!: string;  // "rgb(230,0,0)"
}
