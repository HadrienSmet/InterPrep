import { Type } from "class-transformer";
import { IsNotEmpty, IsObject, IsString, Matches, ValidateNested } from "class-validator";

import { KdfParamsDto } from "./kdf-params.dto";
import { KDF_SALT_PATTERN, SECRET_32_BYTES_PATTERN, WRAPPED_DEK_PATTERN } from "./key-formats";

/** Turns a legacy (v1) account into a v2 one. The legacy password is re-checked so a stolen access token can't replace the keys */
export class UpgradeDto {
	@IsString()
	@IsNotEmpty()
	password!: string;

	@Matches(SECRET_32_BYTES_PATTERN)
	authKey!: string;

	@Matches(KDF_SALT_PATTERN)
	kdfSalt!: string;

	@IsObject()
	@ValidateNested()
	@Type(() => KdfParamsDto)
	kdfParams!: KdfParamsDto;

	@Matches(WRAPPED_DEK_PATTERN)
	wrappedDek!: string;

	@Matches(SECRET_32_BYTES_PATTERN)
	recoveryAuth!: string;

	@Matches(WRAPPED_DEK_PATTERN)
	wrappedDekRecovery!: string;
}
