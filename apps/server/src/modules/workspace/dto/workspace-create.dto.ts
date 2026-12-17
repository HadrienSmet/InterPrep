import { IsNotEmpty, IsArray, IsString, IsOptional } from "class-validator";

export class CreateWorkspaceDto {
    /** One of the user's color panels (ownership checked by the service) */
    @IsOptional()
    @IsString()
    colorPanelId?: string | null;

    @IsString()
    @IsNotEmpty()
    name: string;

    @IsArray()
    @IsString({ each: true })
    languages: Array<string>;

    @IsString()
    nativeLanguage: string;
}
