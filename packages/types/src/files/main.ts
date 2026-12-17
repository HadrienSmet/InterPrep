import { FileAction } from "./actions";

export type PdfFile = {
    readonly actions: Record<number, FileAction>;
	readonly language?: string;
	// @ts-expect-error
    readonly file: File;
    readonly id: string;
    readonly name: string;
};
export type PdfMetadata = {
	readonly language?: string;
	// @ts-expect-error
    readonly file: File;
    readonly id: string;
    readonly name: string;
};
/** As stored server-side: `name` and `filePath` are `enc:v1:` envelopes (or legacy plaintext, "" for a root path) */
export type PdfFileApi = {
    readonly createdAt: Date;
    readonly filePath: string;
    readonly id: string;
    readonly name: string;
    readonly preparationId: string;
    readonly s3Key: string;
    readonly updatedAt: Date;
};
