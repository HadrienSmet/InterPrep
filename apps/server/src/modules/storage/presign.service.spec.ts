import { ConflictException, ForbiddenException } from "@nestjs/common";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { PresignService } from "./presign.service";

jest.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: jest.fn() }));

const USER_ID = "3f0b8c1e-2d4a-4b6f-9e1a-7c5d2b8a0f11";
const OTHER_USER_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const BUCKET = "test-bucket";
const OWN_KEY = `pdf/2026-03-04/${USER_ID}/0d9e2f4a-1b3c-4d5e-8f70-123456789abc.pdf`;

describe("PresignService", () => {
    const getSignedUrlMock = jest.mocked(getSignedUrl);
    const originalEnv = process.env;
    let service: PresignService;
    let prisma: PrismaMock;

    beforeEach(() => {
        process.env = { ...originalEnv, S3_BUCKET: BUCKET, S3_REGION: "fr-par", S3_ACCESS_KEY: "ak", S3_SECRET_KEY: "sk" };
        // A local apps/server/.env (loaded by @prisma/client) may set it: each test starts from the Scaleway default
        delete process.env.S3_ENDPOINT;
        getSignedUrlMock.mockReset();
        getSignedUrlMock.mockResolvedValue("https://signed.example/url");
        prisma = createPrismaMock();
        service = new PresignService(asPrismaService(prisma));
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.useRealTimers();
    });

    describe("presignGet", () => {
        it("signs a GET for a key under the user's own prefix", async () => {
            const result = await service.presignGet({ key: OWN_KEY, userId: USER_ID });

            expect(result).toEqual({ url: "https://signed.example/url" });
            const [, command, options] = getSignedUrlMock.mock.calls[0];
            expect(command).toBeInstanceOf(GetObjectCommand);
            expect((command as GetObjectCommand).input).toEqual({ Bucket: BUCKET, Key: OWN_KEY });
            expect(options).toEqual({ expiresIn: 120 });
        });

        it.each([
            ["another user's file", `pdf/2026-03-04/${OTHER_USER_ID}/file.pdf`],
            ["a key outside the pdf/ prefix", `img/2026-03-04/${USER_ID}/file.pdf`],
            ["too few segments", `pdf/${USER_ID}/file.pdf`],
            ["too many segments", `pdf/2026-03-04/${USER_ID}/nested/file.pdf`],
            ["an empty segment", `pdf//${USER_ID}/file.pdf`],
            ["an empty file name", `pdf/2026-03-04/${USER_ID}/`],
            ["a '.' segment", `pdf/./${USER_ID}/file.pdf`],
            ["a '..' segment", `pdf/2026-03-04/${USER_ID}/..`],
            ["the user id as a prefix only", `pdf/2026-03-04/${USER_ID}-evil/file.pdf`],
            ["an empty key", ""],
        ])("throws ForbiddenException and signs nothing for %s", async (_, key) => {
            await expect(service.presignGet({ key, userId: USER_ID })).rejects.toBeInstanceOf(ForbiddenException);
            expect(getSignedUrlMock).not.toHaveBeenCalled();
        });

        it("throws ForbiddenException when the key query parameter is missing", async () => {
            await expect(service.presignGet({ key: undefined as unknown as string, userId: USER_ID })).rejects.toBeInstanceOf(ForbiddenException);
            expect(getSignedUrlMock).not.toHaveBeenCalled();
        });
    });

    describe("presignPutPdf", () => {
        it("builds a key pdf/<date>/<userId>/<uuid>.<ext> and signs a PUT with the content type", async () => {
            jest.useFakeTimers({ now: new Date("2026-03-04T10:00:00Z") });

            const result = await service.presignPutPdf({ fileName: "Speech.PDF", contentType: "application/pdf", tenantId: USER_ID });

            expect(result.key).toMatch(new RegExp(`^pdf/2026-03-04/${USER_ID}/[0-9a-f-]{36}\\.pdf$`));
            expect(result.s3Uri).toBe(`s3://${BUCKET}/${result.key}`);
            expect(result.headers).toEqual({ "Content-Type": "application/pdf" });
            const [, command] = getSignedUrlMock.mock.calls[0];
            expect(command).toBeInstanceOf(PutObjectCommand);
            expect((command as PutObjectCommand).input).toEqual({ Bucket: BUCKET, Key: result.key, ContentType: "application/pdf" });
        });

        it("produces keys that only their owner can read back", async () => {
            const { key } = await service.presignPutPdf({ fileName: "a.pdf", contentType: "application/pdf", tenantId: USER_ID });

            await expect(service.presignGet({ key, userId: USER_ID })).resolves.toBeDefined();
            await expect(service.presignGet({ key, userId: OTHER_USER_ID })).rejects.toBeInstanceOf(ForbiddenException);
        });

        it.each([
            ["another extension", "payload.html"],
            ["no extension", "README"],
            ["a path-like extension", "a.pdf/../../x"],
        ])("always uses the .pdf extension, whatever the file name (%s)", async (_, fileName) => {
            const { key } = await service.presignPutPdf({ fileName, contentType: "application/pdf", tenantId: USER_ID });

            expect(key).toMatch(new RegExp(`^pdf/\\d{4}-\\d{2}-\\d{2}/${USER_ID}/[0-9a-f-]{36}\\.pdf$`));
        });
    });

    describe("S3 endpoint", () => {
        const resolveEndpoint = async (presignService: PresignService): Promise<string> => {
            const s3 = (presignService as unknown as { readonly s3: { readonly config: { readonly endpoint: () => Promise<{ readonly hostname: string; readonly protocol: string; readonly port?: number; }> } } }).s3;
            const endpoint = await s3.config.endpoint();

            return (`${endpoint.protocol}//${endpoint.hostname}${endpoint.port ? `:${endpoint.port}` : ""}`);
        };

        it("defaults to Scaleway for the configured region", async () => {
            await expect(resolveEndpoint(service)).resolves.toBe("https://s3.fr-par.scw.cloud");
        });

        it("uses S3_ENDPOINT when it is set", async () => {
            process.env.S3_ENDPOINT = "http://localhost:9000";

            await expect(resolveEndpoint(new PresignService(asPrismaService(prisma)))).resolves.toBe("http://localhost:9000");
        });

        it("ignores an empty S3_ENDPOINT", async () => {
            process.env.S3_ENDPOINT = "";

            await expect(resolveEndpoint(new PresignService(asPrismaService(prisma)))).resolves.toBe("https://s3.fr-par.scw.cloud");
        });
    });

    describe("deleteUnreferencedObject (B25)", () => {
        let sendMock: jest.SpyInstance;

        beforeEach(() => {
            sendMock = jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
        });

        afterEach(() => {
            sendMock.mockRestore();
        });

        it("deletes an own object that no file row points to", async () => {
            prisma.pdfFile.count.mockResolvedValue(0);

            await expect(service.deleteUnreferencedObject(OWN_KEY, USER_ID)).resolves.toEqual({ deleted: true });

            expect(prisma.pdfFile.count).toHaveBeenCalledWith({ where: { s3Key: OWN_KEY } });
            expect((sendMock.mock.calls[0][0] as DeleteObjectCommand).input).toEqual({ Bucket: BUCKET, Key: OWN_KEY });
        });

        it("refuses (409) to delete an object still referenced by a file row", async () => {
            prisma.pdfFile.count.mockResolvedValue(1);

            await expect(service.deleteUnreferencedObject(OWN_KEY, USER_ID)).rejects.toBeInstanceOf(ConflictException);
            expect(sendMock).not.toHaveBeenCalled();
        });

        it("refuses (403) a key outside the user's prefix, without looking it up", async () => {
            await expect(service.deleteUnreferencedObject(`pdf/2026-03-04/${OTHER_USER_ID}/f.pdf`, USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
            expect(prisma.pdfFile.count).not.toHaveBeenCalled();
            expect(sendMock).not.toHaveBeenCalled();
        });

        it("reports a failed S3 deletion without throwing", async () => {
            prisma.pdfFile.count.mockResolvedValue(0);
            sendMock.mockRejectedValueOnce(new Error("S3 down"));

            await expect(service.deleteUnreferencedObject(OWN_KEY, USER_ID)).resolves.toEqual({ deleted: false });
        });
    });

    describe("deleteObjects (B18)", () => {
        let sendMock: jest.SpyInstance;

        beforeEach(() => {
            sendMock = jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
        });

        afterEach(() => {
            sendMock.mockRestore();
        });

        it("deletes each of the user's own objects once", async () => {
            await expect(service.deleteObjects([OWN_KEY, OWN_KEY], USER_ID)).resolves.toEqual([]);

            expect(sendMock).toHaveBeenCalledTimes(1);
            const [command] = sendMock.mock.calls[0];
            expect(command).toBeInstanceOf(DeleteObjectCommand);
            expect((command as DeleteObjectCommand).input).toEqual({ Bucket: BUCKET, Key: OWN_KEY });
        });

        it("never deletes a key outside the user's prefix (s3Key is client-provided)", async () => {
            const otherKey = `pdf/2026-03-04/${OTHER_USER_ID}/file.pdf`;

            await expect(service.deleteObjects([otherKey, "../x"], USER_ID)).resolves.toEqual([otherKey, "../x"]);
            expect(sendMock).not.toHaveBeenCalled();
        });

        it("never throws when S3 fails: returns the keys left behind", async () => {
            sendMock.mockRejectedValueOnce(new Error("S3 down"));
            const secondKey = `pdf/2026-03-05/${USER_ID}/second.pdf`;

            await expect(service.deleteObjects([OWN_KEY, secondKey], USER_ID)).resolves.toEqual([OWN_KEY]);
            expect(sendMock).toHaveBeenCalledTimes(2);
        });
    });
});
