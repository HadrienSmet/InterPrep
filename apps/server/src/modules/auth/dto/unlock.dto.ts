import { IsNotEmpty, IsOptional, IsString, Matches, ValidateIf } from "class-validator";

import { SECRET_32_BYTES_PATTERN } from "./key-formats";

// v2 accounts send `authKey`, legacy (v1) accounts `password`: at least one is required
export class UnlockDto {
    @ValidateIf((dto: UnlockDto) => dto.password === undefined)
    @Matches(SECRET_32_BYTES_PATTERN)
    authKey?: string;

    @ValidateIf((dto: UnlockDto) => dto.authKey === undefined)
    @IsString()
    @IsNotEmpty()
    password?: string;

    /** Sent by the web client but ignored: the user id is always taken from the access token */
    @IsOptional()
    @IsString()
    userId?: string;
}
