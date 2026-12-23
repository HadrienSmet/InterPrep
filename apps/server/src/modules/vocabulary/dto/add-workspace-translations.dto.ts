import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsNotEmpty, IsObject, IsString, ValidateNested } from "class-validator";

import { IsEncryptedValuesRecord } from "src/common";

/** Max terms per request (the client also keeps each request under the 100 kB body limit) */
export const MAX_TRANSLATIONS_TERMS = 200;

export class TermTranslationsDto {
    @IsString()
    @IsNotEmpty()
    id!: string;

    /** locale → encrypted translation (`enc:v2:` envelope), only for the locales to fill */
    @IsObject()
    @IsEncryptedValuesRecord()
    translations!: Record<string, string>;
}

/** Translations added to existing terms when a workspace gains a language */
export class AddWorkspaceTranslationsDto {
    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(MAX_TRANSLATIONS_TERMS)
    @ValidateNested({ each: true })
    @Type(() => TermTranslationsDto)
    terms!: TermTranslationsDto[];
}
