import { Type } from "class-transformer";
import {
	ArrayMaxSize,
	IsArray,
	IsInt,
	IsNotEmpty,
	IsObject,
	IsOptional,
	IsString,
	Matches,
	Min,
	ValidateNested,
} from "class-validator";

import { ENCRYPTED_FIELD_PATTERN } from "../encrypted-field";

/** Max items per list in one request (the client also keeps each request under the 100 kB body limit) */
export const MAX_MIGRATION_ITEMS = 200;

/** Compare-and-swap of one string column: written only if the stored value is still exactly `from` */
export class EncryptedStringSwapDto {
	/** Legacy plaintext value, as returned by the API */
	@IsString()
	@IsNotEmpty()
	from!: string;

	/** Encrypted envelope of the same value */
	@IsString()
	@Matches(ENCRYPTED_FIELD_PATTERN)
	to!: string;
}

/** Compare-and-swap of VocabularyTerm.translations (locale → text): the whole map must still equal `from` */
export class TranslationsSwapDto {
	@IsObject()
	from!: Record<string, string>;

	@IsObject()
	to!: Record<string, string>;
}

export class WorkspaceNameMigrationDto {
	@IsString()
	@IsNotEmpty()
	id!: string;

	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	name!: EncryptedStringSwapDto;
}

export class PreparationTitleMigrationDto {
	@IsString()
	@IsNotEmpty()
	id!: string;

	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	title!: EncryptedStringSwapDto;
}

export class PdfFileMigrationDto {
	@IsOptional()
	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	filePath?: EncryptedStringSwapDto;

	@IsString()
	@IsNotEmpty()
	id!: string;

	@IsOptional()
	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	name?: EncryptedStringSwapDto;
}

/** Occurrences are addressed by their unique key (pdfFileId, pageIndex, termId): their row id is not exposed */
export class OccurrenceMigrationDto {
	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	filePath!: EncryptedStringSwapDto;

	@IsInt()
	@Min(0)
	pageIndex!: number;

	@IsString()
	@IsNotEmpty()
	pdfFileId!: string;

	@IsString()
	@IsNotEmpty()
	termId!: string;
}

export class TermMigrationDto {
	@IsString()
	@IsNotEmpty()
	id!: string;

	@ValidateNested()
	@Type(() => TranslationsSwapDto)
	translations!: TranslationsSwapDto;
}

/** S7: colour panel name */
export class ColorPanelNameMigrationDto {
	@IsString()
	@IsNotEmpty()
	id!: string;

	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	name!: EncryptedStringSwapDto;
}

/** S7: colour swatch name (its colour value stays in clear) */
export class ColorSwatchNameMigrationDto {
	@IsString()
	@IsNotEmpty()
	id!: string;

	@ValidateNested()
	@Type(() => EncryptedStringSwapDto)
	name!: EncryptedStringSwapDto;
}

export class MigrateEncryptedFieldsDto {
	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => ColorPanelNameMigrationDto)
	colorPanels?: Array<ColorPanelNameMigrationDto>;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => ColorSwatchNameMigrationDto)
	colorSwatches?: Array<ColorSwatchNameMigrationDto>;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => OccurrenceMigrationDto)
	occurrences?: Array<OccurrenceMigrationDto>;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => PdfFileMigrationDto)
	pdfFiles?: Array<PdfFileMigrationDto>;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => PreparationTitleMigrationDto)
	preparations?: Array<PreparationTitleMigrationDto>;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => TermMigrationDto)
	terms?: Array<TermMigrationDto>;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_MIGRATION_ITEMS)
	@ValidateNested({ each: true })
	@Type(() => WorkspaceNameMigrationDto)
	workspaces?: Array<WorkspaceNameMigrationDto>;
}
