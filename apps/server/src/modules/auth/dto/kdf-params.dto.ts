import { IsIn, IsInt, Max, Min } from "class-validator";

import { KDF_ALGO_ARGON2ID, KDF_PARAMS_BOUNDS } from "./key-formats";

/** Argon2id parameters of the client-side key derivation, stored per user so they can be raised later */
export class KdfParamsDto {
	@IsIn([KDF_ALGO_ARGON2ID])
	algo!: typeof KDF_ALGO_ARGON2ID;

	@IsInt()
	@Min(KDF_PARAMS_BOUNDS.minMemoryKiB)
	@Max(KDF_PARAMS_BOUNDS.maxMemoryKiB)
	memoryKiB!: number;

	@IsInt()
	@Min(KDF_PARAMS_BOUNDS.minIterations)
	@Max(KDF_PARAMS_BOUNDS.maxIterations)
	iterations!: number;

	@IsInt()
	@Min(KDF_PARAMS_BOUNDS.minParallelism)
	@Max(KDF_PARAMS_BOUNDS.maxParallelism)
	parallelism!: number;
}
