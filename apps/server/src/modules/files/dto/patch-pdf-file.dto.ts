import { Type } from "class-transformer";
import { 
	IsArray, 
	IsNotEmpty, 
	IsOptional, 
	IsString,
	ValidateNested, 
} from "class-validator";

import { IsEncryptedValue } from "src/common";

export class PatchPdfFileDto {
    @IsOptional()
    @IsEncryptedValue()
    filePath?: string;
	@IsOptional()
	@IsString()
	language?: string;
    @IsOptional()
    @IsEncryptedValue()
    name?: string;
}

// No `actions` here: they are encrypted client-side and only written through the chunk upload
class PatchedPdfFile {
    @IsOptional()
    @IsEncryptedValue()
    filePath: string;
    @IsString()
    @IsNotEmpty()
    id: string;
	@IsOptional()
	@IsString()
	language?: string;
    @IsOptional()
    @IsEncryptedValue()
    name: string;
}
export class PatchPdfFilesDto {
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => PatchedPdfFile)
    files: Array<PatchedPdfFile>;
}
