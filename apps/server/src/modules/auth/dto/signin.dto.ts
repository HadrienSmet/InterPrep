import { IsNotEmpty, IsString, Matches, ValidateIf } from "class-validator";

import { SECRET_32_BYTES_PATTERN } from "./key-formats";

// The email and password format are not checked here: a malformed email or weak password must still answer
// 403 "wrong_credentials" (mapped by the web app), not a validation 400.
// v2 accounts send `authKey`, legacy (v1) accounts `password`: at least one is required
export class SigninDto {
    @IsString()
    @IsNotEmpty()
    email!: string;

    @ValidateIf((dto: SigninDto) => dto.password === undefined)
    @Matches(SECRET_32_BYTES_PATTERN)
    authKey?: string;

    @ValidateIf((dto: SigninDto) => dto.authKey === undefined)
    @IsString()
    @IsNotEmpty()
    password?: string;
}
