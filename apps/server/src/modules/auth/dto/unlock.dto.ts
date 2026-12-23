import { IsOptional, IsString, Matches } from "class-validator";

import { SECRET_32_BYTES_PATTERN } from "./key-formats";

export class UnlockDto {
    @Matches(SECRET_32_BYTES_PATTERN)
    authKey!: string;

    /** Sent by the web client but ignored: the user id is always taken from the access token */
    @IsOptional()
    @IsString()
    userId?: string;
}
