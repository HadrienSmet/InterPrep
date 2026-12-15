import { ConflictException, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { DeleteObjectCommand, S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import * as crypto from "crypto";

import { PrismaService } from "../prisma";

@Injectable()
export class PresignService {
    private readonly logger = new Logger(PresignService.name);

    constructor(private readonly prisma: PrismaService) { }

    private readonly bucket = process.env.S3_BUCKET!;
    private readonly s3 = new S3Client({
        region: process.env.S3_REGION,
        // Defaults to Scaleway Object Storage; S3_ENDPOINT overrides it (e.g. a local S3-compatible server)
        endpoint: process.env.S3_ENDPOINT || `https://s3.${process.env.S3_REGION}.scw.cloud`,
        forcePathStyle: true,
        credentials: {
            accessKeyId: process.env.S3_ACCESS_KEY!,
            secretAccessKey: process.env.S3_SECRET_KEY!,
        },
    });

    async presignPutPdf(opts: {
        fileName: string;
        contentType: string;  // "application/pdf"
        tenantId: string;     // ton workspaceId par ex.
        ttlSeconds?: number;  // 60–300s
    }) {
        // Only PDFs are presigned: the extension is fixed instead of being derived from the client-provided file name
        const key = [
            "pdf",
            new Date().toISOString().slice(0, 10),
            opts.tenantId,
            crypto.randomUUID() + ".pdf",
        ].join("/");

        const cmd = new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            ContentType: opts.contentType,
            // ACL par défaut: private
        });

        const url = await getSignedUrl(this.s3, cmd, { expiresIn: opts.ttlSeconds ?? 120 });
        return {
            url,
            key,
            headers: { "Content-Type": opts.contentType },
            s3Uri: `s3://${this.bucket}/${key}`,
        };
    }

    /** Keys are built by presignPutPdf as "pdf/<date>/<userId>/<uuid>.<ext>": only the owner may read or delete them */
    private isOwnKey(key: unknown, userId: string): boolean {
        const segments = typeof key === "string" ? key.split("/") : [];

        return (
            segments.length === 4 &&
            segments[0] === "pdf" &&
            segments[2] === userId &&
            !segments.some(segment => segment === "" || segment === "." || segment === "..")
        );
    }

    async presignGet(opts: { key: string; userId: string; ttlSeconds?: number; }) {
        if (!this.isOwnKey(opts.key, opts.userId)) {
            throw new ForbiddenException();
        }

        const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: opts.key });
        const url = await getSignedUrl(this.s3, cmd, { expiresIn: opts.ttlSeconds ?? 120 });

        return { url };
    }

    /**
     * Best-effort deletion of stored objects (files or preparations deleted from the database). Never throws: a failure
     * only leaves an orphan object behind, which must not undo or fail the database deletion. Keys outside the user's
     * own prefix are never deleted (`s3Key` is provided by the client when a file is created). Returns the keys that
     * were not deleted (logged).
     */
    async deleteObjects(keys: Array<string>, userId: string): Promise<Array<string>> {
        const failedKeys: Array<string> = [];

        for (const key of new Set(keys)) {
            if (!this.isOwnKey(key, userId)) {
                failedKeys.push(key);
                this.logger.warn(`S3 object ${key} not deleted: outside the user's prefix`);
                continue;
            }

            try {
                await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
            } catch (error) {
                failedKeys.push(key);
                this.logger.warn(`S3 object ${key} could not be deleted: ${error instanceof Error ? error.message : String(error)}`);
            }
        }

        return (failedKeys);
    }

    /**
     * B25: deletes an uploaded object no file row points to (the client uploaded the PDF, then creating its PdfFile row
     * failed). Only keys under the user's own prefix (403 otherwise), and never an object still referenced by a file
     * row (409 `still_referenced`: e.g. the row was created but its response was lost).
     */
    async deleteUnreferencedObject(key: string, userId: string): Promise<{ deleted: boolean; }> {
        if (!this.isOwnKey(key, userId)) {
            throw new ForbiddenException();
        }

        const references = await this.prisma.pdfFile.count({ where: { s3Key: key } });
        if (references > 0) {
            throw new ConflictException("still_referenced");
        }

        const failedKeys = await this.deleteObjects([key], userId);

        return ({ deleted: failedKeys.length === 0 });
    }
}
