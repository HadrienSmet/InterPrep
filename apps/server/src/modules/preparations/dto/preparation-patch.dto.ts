import { IsEncryptedValue } from "src/common";

export class PatchPreparationDto {
	@IsEncryptedValue()
	title!: string;
}
