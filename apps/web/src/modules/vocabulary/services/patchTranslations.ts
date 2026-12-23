import { call, HTTP_METHODS } from "@/utils";

export type TermTranslationsToAdd = {
    readonly id: string;
    /** locale → `enc:v2:` envelope bound to (term id, locale) */
    readonly translations: Record<string, string>;
};
type PatchTranslationsParams = {
    readonly terms: Array<TermTranslationsToAdd>;
    readonly workspaceId: string;
};
/** Fills translations of languages added to the workspace (never overwrites a translation that has a value) */
export const patchTranslations = async ({ terms, workspaceId }: PatchTranslationsParams) => {
    const response = await call<{ readonly updated: number; readonly skipped: number; }>({
        body: { terms },
        method: HTTP_METHODS.PATCH,
        route: `workspaces/${workspaceId}/vocabulary/translations`,
    });

    return (response);
};
