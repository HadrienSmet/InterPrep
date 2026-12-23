import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { FilesController } from "./files.controller";
import { FilesService } from "./files.service";

const USER_ID = "user-1";
const BASE_URL = "/preparations/prep-1/files";
const FILE_UUID = "3f2b8c1e-7a4d-4e6f-9b0a-1c2d3e4f5a6b";
// Well-formed v2 envelopes (the server only checks the shape)
const NAME_ENVELOPE = "enc:v2:" + Buffer.alloc(40, 1).toString("base64url");
const PATH_ENVELOPE = "enc:v2:" + Buffer.alloc(48, 2).toString("base64url");

describe("FilesController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<FilesService, "create" | "receiveChunk" | "getAll" | "getActions" | "patch" | "patchOne" | "remove">>;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = {
            create: jest.fn(),
            receiveChunk: jest.fn(),
            getAll: jest.fn(),
            getActions: jest.fn(),
            patch: jest.fn(),
            patchOne: jest.fn(),
            remove: jest.fn(),
        };
        app = await createHttpTestApp(FilesController, [{ provide: FilesService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("is protected by JwtAuthGuard at controller level", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, FilesController)).toEqual([JwtAuthGuard]);
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(app.getHttpServer()).get(BASE_URL).expect(401);

        expect(service.getAll).not.toHaveBeenCalled();
    });

    it("forwards the token user id first when creating a file", async () => {
        const body = { filePath: PATH_ENVELOPE, id: FILE_UUID, name: NAME_ENVELOPE, s3Key: "pdf/x/user-1/a.pdf" };

        await request(app.getHttpServer()).post(BASE_URL).set("Authorization", authHeader).send(body).expect(201);

        expect(service.create).toHaveBeenCalledWith(USER_ID, "prep-1", body);
    });

    it("forwards the token user id first when deleting a file (B18)", async () => {
        service.remove.mockResolvedValue({ id: "file-1" });

        await request(app.getHttpServer()).delete(`${BASE_URL}/file-1`).set("Authorization", authHeader).expect(200, { id: "file-1" });

        expect(service.remove).toHaveBeenCalledWith(USER_ID, "prep-1", "file-1");
    });

    it("forwards the token user id first when uploading a chunk", async () => {
        const body = { uploadId: "u", index: 0, total: 1, chunkB64: "AA==", checksum: "c", encoding: "gzip" };

        await request(app.getHttpServer()).post(`${BASE_URL}/file-1/actions/chunk`).set("Authorization", authHeader).send(body).expect(201);

        expect(service.receiveChunk).toHaveBeenCalledWith(USER_ID, "prep-1", "file-1", body);
    });

    it("forwards the token user id first when listing files", async () => {
        service.getAll.mockResolvedValue([]);

        await request(app.getHttpServer()).get(BASE_URL).set("Authorization", authHeader).expect(200);

        expect(service.getAll).toHaveBeenCalledWith(USER_ID, "prep-1");
    });

    it("forwards the token user id first when reading actions", async () => {
        await request(app.getHttpServer()).get(`${BASE_URL}/file-1/actions`).set("Authorization", authHeader).expect(200);

        expect(service.getActions).toHaveBeenCalledWith(USER_ID, "prep-1", "file-1");
    });

    it("forwards the token user id first when patching several files", async () => {
        const body = { files: [{ id: "file-1", name: NAME_ENVELOPE }] };

        await request(app.getHttpServer()).patch(BASE_URL).set("Authorization", authHeader).send(body).expect(200);

        expect(service.patch).toHaveBeenCalledWith(USER_ID, "prep-1", body);
    });

    it("forwards the token user id first when patching one file", async () => {
        await request(app.getHttpServer()).patch(`${BASE_URL}/file-1`).set("Authorization", authHeader).send({ language: "fr" }).expect(200);

        expect(service.patchOne).toHaveBeenCalledWith(USER_ID, "prep-1", "file-1", { language: "fr" });
    });

    it("rejects a PATCH body trying to move a file to another preparation (whitelist validation)", async () => {
        await request(app.getHttpServer())
            .patch(`${BASE_URL}/file-1`)
            .set("Authorization", authHeader)
            .send({ preparationId: "someone-elses-prep" })
            .expect(400);

        expect(service.patchOne).not.toHaveBeenCalled();
    });

    describe("validation (global ValidationPipe, S1 / B6)", () => {
        // Shapes copied from apps/web: postApi.ts (create) and prepareCompressedChunks.ts (UploadChunk)
        const WEB_CREATE_BODY = { filePath: PATH_ENVELOPE, id: FILE_UUID, language: "en", name: NAME_ENVELOPE, s3Key: "pdf/2026-01-01/user-1/x.pdf" };
        const WEB_CHUNK_BODY = { checksum: "c2hhMjU2", chunkB64: "H4sIAAAAAAAA", encoding: "gzip", index: 1, total: 3, uploadId: "8b5e0a52-6d2b-4f0e-9d1c-2f6b7e4c1a90" };

        it("accepts the web create payload", async () => {
            await request(app.getHttpServer()).post(BASE_URL).set("Authorization", authHeader).send(WEB_CREATE_BODY).expect(201);

            expect(service.create).toHaveBeenCalledWith(USER_ID, "prep-1", WEB_CREATE_BODY);
        });

        it("accepts an empty filePath (root folder, never encrypted)", async () => {
            await request(app.getHttpServer()).post(BASE_URL).set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, filePath: "" }).expect(201);

            expect(service.create).toHaveBeenCalled();
        });

        it.each([
            ["without id", { id: undefined }],
            ["with a server-style cuid id", { id: "clx0abcd0000qwer1234tyui" }],
            ["with an uppercase UUID", { id: FILE_UUID.toUpperCase() }],
            ["with a UUID v1", { id: "3f2b8c1e-7a4d-1e6f-9b0a-1c2d3e4f5a6b" }],
            ["with a plaintext name", { name: "a.pdf" }],
            ["with a v1 name", { name: "enc:v1:" + Buffer.alloc(40, 1).toString("base64url") }],
            ["with a plaintext filePath", { filePath: "/speeches/a.pdf" }],
            ["with a {iv, payload} JSON filePath", { filePath: "{\"iv\":\"aXY=\",\"payload\":\"cA==\"}" }],
        ])("rejects a create payload %s with 400", async (_, override) => {
            await request(app.getHttpServer()).post(BASE_URL).set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, ...override }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it.each([
            ["a plaintext name", { name: "b.pdf" }],
            ["a plaintext filePath", { filePath: "/speeches/b.pdf" }],
            ["a v1 name", { name: "enc:v1:" + Buffer.alloc(40, 1).toString("base64url") }],
        ])("rejects a PATCH of one file with %s with 400", async (_, body) => {
            await request(app.getHttpServer()).patch(`${BASE_URL}/file-1`).set("Authorization", authHeader).send(body).expect(400);

            expect(service.patchOne).not.toHaveBeenCalled();
        });

        it.each([
            ["a plaintext name", { name: "b.pdf" }],
            ["a plaintext filePath", { filePath: "/speeches/b.pdf" }],
        ])("rejects a bulk PATCH with %s with 400", async (_, override) => {
            await request(app.getHttpServer()).patch(BASE_URL).set("Authorization", authHeader).send({ files: [{ id: "file-1", ...override }] }).expect(400);

            expect(service.patch).not.toHaveBeenCalled();
        });

        it("accepts a PATCH of one file with v2 name and filePath", async () => {
            const body = { filePath: PATH_ENVELOPE, name: NAME_ENVELOPE };

            await request(app.getHttpServer()).patch(`${BASE_URL}/file-1`).set("Authorization", authHeader).send(body).expect(200);

            expect(service.patchOne).toHaveBeenCalledWith(USER_ID, "prep-1", "file-1", body);
        });

        it("rejects actions in a bulk PATCH so they can only be written encrypted through the chunk upload", async () => {
            await request(app.getHttpServer()).patch(BASE_URL).set("Authorization", authHeader).send({ files: [{ id: "file-1", actions: "{\"plain\":true}" }] }).expect(400);

            expect(service.patch).not.toHaveBeenCalled();
        });

        it("rejects a create payload with an unknown field (e.g. actions) with 400", async () => {
            await request(app.getHttpServer()).post(BASE_URL).set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, actions: "{}" }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it("accepts the web chunk payload with a numeric index", async () => {
            await request(app.getHttpServer()).post(`${BASE_URL}/file-1/actions/chunk`).set("Authorization", authHeader).send(WEB_CHUNK_BODY).expect(201);

            expect(service.receiveChunk).toHaveBeenCalledWith(USER_ID, "prep-1", "file-1", WEB_CHUNK_BODY);
        });

        it.each([
            ["a string index", { index: "1" }],
            ["a negative index", { index: -1 }],
            ["a fractional index", { index: 0.5 }],
            ["a zero total", { total: 0 }],
            ["another encoding", { encoding: "br" }],
            ["an empty upload id", { uploadId: "" }],
            ["an unknown field", { fileId: "file-2" }],
        ])("rejects a chunk with %s with 400", async (_, override) => {
            await request(app.getHttpServer())
                .post(`${BASE_URL}/file-1/actions/chunk`)
                .set("Authorization", authHeader)
                .send({ ...WEB_CHUNK_BODY, ...override })
                .expect(400);

            expect(service.receiveChunk).not.toHaveBeenCalled();
        });

        it("accepts the web PATCH payload (patchApi.ts FileToPatch)", async () => {
            const body = { files: [{ filePath: PATH_ENVELOPE, id: "file-1", language: "fr", name: NAME_ENVELOPE }] };

            await request(app.getHttpServer()).patch(BASE_URL).set("Authorization", authHeader).send(body).expect(200);

            expect(service.patch).toHaveBeenCalledWith(USER_ID, "prep-1", body);
        });
    });
});
