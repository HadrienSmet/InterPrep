import { IsNotEmpty, IsString, Matches } from "class-validator";

import { SECRET_32_BYTES_PATTERN } from "./key-formats";

// The email format is not checked here: a malformed email must still answer 403 "wrong_credentials"
// (mapped by the web app), not a validation 400. A `password` field is rejected by the global ValidationPipe
export class SigninDto {
    @IsString()
    @IsNotEmpty()
    email!: string;

    @Matches(SECRET_32_BYTES_PATTERN)
    authKey!: string;
}
