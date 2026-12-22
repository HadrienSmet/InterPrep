import { IsNotEmpty, IsString } from "class-validator";

export class PreloginDto {
	@IsString()
	@IsNotEmpty()
	email!: string;
}
