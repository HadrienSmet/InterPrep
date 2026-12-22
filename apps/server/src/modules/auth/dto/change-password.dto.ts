import { Type } from "class-transformer";
import { IsObject, Matches, ValidateNested } from "class-validator";

import { KdfParamsDto } from "./kdf-params.dto";
import { KDF_SALT_PATTERN, SECRET_32_BYTES_PATTERN, WRAPPED_DEK_PATTERN } from "./key-formats";

/** v2 password change: the data key does not change, it is only re-wrapped by the KEK of the new password */
export class ChangePasswordDto {
	@Matches(SECRET_32_BYTES_PATTERN)
	currentAuthKey!: string;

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
}
