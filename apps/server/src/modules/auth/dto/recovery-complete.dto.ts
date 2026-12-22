import { Type } from "class-transformer";
import { IsNotEmpty, IsObject, IsString, Matches, ValidateNested } from "class-validator";

import { KdfParamsDto } from "./kdf-params.dto";
import { KDF_SALT_PATTERN, SECRET_32_BYTES_PATTERN, WRAPPED_DEK_PATTERN } from "./key-formats";

/**
 * Sets a new password with the recovery key (`recoveryAuth`), which is replaced at the same time by a new one
 * (`newRecoveryAuth`, `newWrappedDekRecovery`). The email format is not checked, like recovery/start
 */
export class RecoveryCompleteDto {
	@IsString()
	@IsNotEmpty()
	email!: string;

	@Matches(SECRET_32_BYTES_PATTERN)
	recoveryAuth!: string;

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
	newRecoveryAuth!: string;

	@Matches(WRAPPED_DEK_PATTERN)
	newWrappedDekRecovery!: string;
}
