import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { PresignController } from "./presign.controller";
import { PresignService } from "./presign.service";

const USER_ID = "user-1";

describe("PresignController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<PresignService, "deleteUnreferencedObject" | "presignGet" | "presignPutPdf">>;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = { deleteUnreferencedObject: jest.fn(), presignGet: jest.fn(), presignPutPdf: jest.fn() };
        app = await createHttpTestApp(PresignController, [{ provide: PresignService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("is protected by JwtAuthGuard at controller level", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, PresignController)).toEqual([JwtAuthGuard]);
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(app.getHttpServer()).get("/uploads/presign-get?key=k").expect(401);

        expect(service.presignGet).not.toHaveBeenCalled();
    });

    it("checks GET presigning against the user id from the token", async () => {
        service.presignGet.mockResolvedValue({ url: "https://signed" });

        await request(app.getHttpServer()).get("/uploads/presign-get?key=pdf/d/user-1/f.pdf").set("Authorization", authHeader).expect(200, { url: "https://signed" });

        expect(service.presignGet).toHaveBeenCalledWith({ key: "pdf/d/user-1/f.pdf", userId: USER_ID });
    });

    it("deletes an unreferenced object for the token user (B25)", async () => {
        service.deleteUnreferencedObject.mockResolvedValue({ deleted: true });

        await request(app.getHttpServer())
            .delete("/uploads/object?key=pdf/d/user-1/f.pdf")
            .set("Authorization", authHeader)
            .expect(200, { deleted: true });

        expect(service.deleteUnreferencedObject).toHaveBeenCalledWith("pdf/d/user-1/f.pdf", USER_ID);
    });

    it("rejects an object deletion without key with 400", async () => {
        await request(app.getHttpServer()).delete("/uploads/object").set("Authorization", authHeader).expect(400);

        expect(service.deleteUnreferencedObject).not.toHaveBeenCalled();
    });

    it("uses the token user id as the upload prefix", async () => {
        await request(app.getHttpServer())
            .post("/uploads/presign-put-pdf")
            .set("Authorization", authHeader)
            .send({ fileName: "a.pdf", contentType: "application/pdf" })
            .expect(201);

        expect(service.presignPutPdf).toHaveBeenCalledWith({ fileName: "a.pdf", contentType: "application/pdf", tenantId: USER_ID });
    });

    it("rejects a client-provided tenantId with 400 instead of trusting it", async () => {
        await request(app.getHttpServer())
            .post("/uploads/presign-put-pdf")
            .set("Authorization", authHeader)
            .send({ fileName: "a.pdf", contentType: "application/pdf", tenantId: "someone-else" })
            .expect(400);

        expect(service.presignPutPdf).not.toHaveBeenCalled();
    });

    it("rejects a missing file name with 400", async () => {
        await request(app.getHttpServer())
            .post("/uploads/presign-put-pdf")
            .set("Authorization", authHeader)
            .send({ contentType: "application/pdf" })
            .expect(400);

        expect(service.presignPutPdf).not.toHaveBeenCalled();
    });

    it("refuses to presign uploads that are not PDFs", async () => {
        const response = await request(app.getHttpServer())
            .post("/uploads/presign-put-pdf")
            .set("Authorization", authHeader)
            .send({ fileName: "a.exe", contentType: "application/octet-stream" });

        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(service.presignPutPdf).not.toHaveBeenCalled();
    });

    it("answers 400 to a non-PDF content type (S6)", async () => {
        await request(app.getHttpServer())
            .post("/uploads/presign-put-pdf")
            .set("Authorization", authHeader)
            .send({ fileName: "a.exe", contentType: "application/octet-stream" })
            .expect(400);

        expect(service.presignPutPdf).not.toHaveBeenCalled();
    });
});
