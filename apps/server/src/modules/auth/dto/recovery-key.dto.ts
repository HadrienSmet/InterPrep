import { Matches } from "class-validator";

import { SECRET_32_BYTES_PATTERN, WRAPPED_DEK_PATTERN } from "./key-formats";

/** Replaces the recovery key of a v2 account; `authKey` proves the current password */
export class ReplaceRecoveryKeyDto {
	@Matches(SECRET_32_BYTES_PATTERN)
	authKey!: string;

	@Matches(SECRET_32_BYTES_PATTERN)
	recoveryAuth!: string;

	@Matches(WRAPPED_DEK_PATTERN)
	wrappedDekRecovery!: string;
}
