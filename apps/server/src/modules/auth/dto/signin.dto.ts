import { IsNotEmpty, IsString } from "class-validator";

// Format and strength are only enforced at signup: a malformed email or weak password must still answer
// 403 "wrong_credentials" (mapped by the web app), not a validation 400
export class SigninDto {
    @IsString()
    @IsNotEmpty()
    email: string;

    @IsString()
    @IsNotEmpty()
    password: string;
}
