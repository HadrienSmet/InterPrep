import { FileAction } from "./actions";

export type PdfFile = {
    readonly actions: Record<number, FileAction>;
	readonly language?: string;
	/** Decrypted content, only for a file added in this session. A saved file is loaded on demand from `s3Key` */
	// @ts-expect-error
    readonly file?: File;
    readonly id: string;
    readonly name: string;
	/** S3 key of the encrypted content of a saved file */
	readonly s3Key?: string;
};
export type PdfMetadata = {
	readonly language?: string;
	/** Decrypted content, only for a file added in this session. A saved file is loaded on demand from `s3Key` */
	// @ts-expect-error
    readonly file?: File;
    readonly id: string;
    readonly name: string;
	/** S3 key of the encrypted content of a saved file */
	readonly s3Key?: string;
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
