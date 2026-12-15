import { PdfFile } from "@repo/types";

import { FIRST_PAGE } from "@/modules/files";

export const getDefaultPdfActions = () => ({ [FIRST_PAGE]: { elements: [] } });
/**
 * A dropped file gets a unique temporary id until it is saved (then the server id replaces it): two new files with
 * the same name in different folders must not share an id, their actions and vocabulary are keyed by it (B19).
 */
export const getDefaultPdfFile = (file: File): PdfFile => ({
    actions: getDefaultPdfActions(),
    file,
    id: crypto.randomUUID(),
    name: file.name,
});
