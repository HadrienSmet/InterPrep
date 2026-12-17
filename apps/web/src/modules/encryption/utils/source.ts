import { getAll as getAllColorPanels } from "@/modules/colorPanel/service";
import { FILES } from "@/modules/files";
import { PREPARATION } from "@/modules/preparations";
import { VOCABULARY } from "@/modules/vocabulary";
import { getAll as getAllWorkspaces } from "@/modules/workspace/services";

import { submitMigrationBatch } from "../services";
import { MigrationSource } from "../types";

/** The migration reads through the existing GET routes and writes through POST /encryption-migration/batch */
export const apiMigrationSource: MigrationSource = {
	listColorPanels: () => getAllColorPanels(),
	listFiles: (preparationId) => FILES.getAllApi(preparationId),
	listPreparations: (workspaceId) => PREPARATION.getAll(workspaceId),
	listWorkspaceTerms: (workspaceId) => VOCABULARY.getAllFromWorkspace(workspaceId),
	listWorkspaces: () => getAllWorkspaces(),
	submitBatch: (batch) => submitMigrationBatch(batch),
};
