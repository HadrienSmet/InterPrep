import { Type } from "class-transformer";
import { IsEmail, IsObject, Matches, ValidateNested } from "class-validator";

import { KdfParamsDto } from "./kdf-params.dto";
import { KDF_SALT_PATTERN, SECRET_32_BYTES_PATTERN, WRAPPED_DEK_PATTERN } from "./key-formats";

// New accounts are always v2: the password never reaches the server, so its policy is enforced by the web client
export class SignupDto {
	@IsEmail()
	email!: string;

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
