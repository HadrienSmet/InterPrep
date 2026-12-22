import { IsNotEmpty, IsString, Matches } from "class-validator";

import { SECRET_32_BYTES_PATTERN } from "./key-formats";

// The email format is not checked: a malformed email must answer the same 403 "recovery_failed" as an unknown one
export class RecoveryStartDto {
	@IsString()
	@IsNotEmpty()
	email!: string;

	@Matches(SECRET_32_BYTES_PATTERN)
	recoveryAuth!: string;
}
