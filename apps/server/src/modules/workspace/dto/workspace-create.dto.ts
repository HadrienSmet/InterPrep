import { IsNotEmpty, IsArray, IsString } from "class-validator";

export class CreateWorkspaceDto {
    @IsString()
    @IsNotEmpty()
    name: string;

    @IsArray()
    @IsString({ each: true })
    languages: Array<string>;

    @IsString()
    nativeLanguage: string;
}
