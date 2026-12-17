import { IsNotEmpty, IsOptional, IsString } from "class-validator";

export class UnlockDto {
    @IsString()
    @IsNotEmpty()
    password: string;

    /** Sent by the web client but ignored: the user id is always taken from the access token */
    @IsOptional()
    @IsString()
    userId?: string;
}
