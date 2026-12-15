import { IsIn, IsInt, IsNotEmpty, IsString, Min } from "class-validator";

export class UploadChunkDto {
	@IsString()
	@IsNotEmpty()
	chunkB64: string;
	@IsString()
	@IsNotEmpty()
	checksum: string;
	@IsIn(["gzip"])
	encoding: "gzip";
	/** 0-based, must be < total (checked by the service) */
	@IsInt()
	@Min(0)
	index: number;
	@IsInt()
	@Min(1)
	total: number;
	@IsString()
	@IsNotEmpty()
	uploadId: string;
}
