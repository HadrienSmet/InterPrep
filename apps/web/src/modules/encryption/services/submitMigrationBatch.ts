import { call, CallOutput, HTTP_METHODS } from "@/utils";

import { MigrationBatch, MigrationBatchResult } from "../types";

import { ROUTE } from "./const";

/** Compare-and-swap of legacy plaintext fields by their encrypted values (ownership checked server-side) */
export const submitMigrationBatch = async (batch: MigrationBatch): Promise<CallOutput<MigrationBatchResult>> => {
	const response = await call<MigrationBatchResult>({
		body: batch,
		method: HTTP_METHODS.POST,
		route: `${ROUTE}/batch`,
	});

	return (response);
};
