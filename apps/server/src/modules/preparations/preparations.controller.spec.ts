import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { PreparationsController } from "./preparations.controller";
import { PreparationsService } from "./preparations.service";

const USER_ID = "user-1";
// Workspace ids are UUIDs and PATCH validates it with ParseUUIDPipe
const WORKSPACE_ID = "6f1c1f3e-6a7b-4c84-9d6a-1c1b5b0f2a11";

describe("PreparationsController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<PreparationsService, "create" | "listByWorkspace" | "patch" | "remove">>;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = { create: jest.fn(), listByWorkspace: jest.fn(), patch: jest.fn(), remove: jest.fn() };
        app = await createHttpTestApp(PreparationsController, [{ provide: PreparationsService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("is protected by JwtAuthGuard at controller level", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, PreparationsController)).toEqual([JwtAuthGuard]);
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(app.getHttpServer()).get(`/workspaces/${WORKSPACE_ID}/preparations`).expect(401);

        expect(service.listByWorkspace).not.toHaveBeenCalled();
    });

    it("forwards the token user id first when deleting (B18)", async () => {
        service.remove.mockResolvedValue({ id: "prep-1" });

        await request(app.getHttpServer()).delete(`/workspaces/${WORKSPACE_ID}/preparations/prep-1`).set("Authorization", authHeader).expect(200, { id: "prep-1" });

        expect(service.remove).toHaveBeenCalledWith(USER_ID, WORKSPACE_ID, "prep-1");
    });

    it("forwards the token user id first when creating", async () => {
        service.create.mockResolvedValue({ id: "prep-1" } as never);

        await request(app.getHttpServer())
            .post(`/workspaces/${WORKSPACE_ID}/preparations`)
            .set("Authorization", authHeader)
            .send({ title: "Briefing" })
            .expect(201, { id: "prep-1" });

        expect(service.create).toHaveBeenCalledWith(USER_ID, WORKSPACE_ID, { title: "Briefing" });
    });

    it("forwards the token user id first when listing", async () => {
        service.listByWorkspace.mockResolvedValue([]);

        await request(app.getHttpServer()).get(`/workspaces/${WORKSPACE_ID}/preparations`).set("Authorization", authHeader).expect(200);

        expect(service.listByWorkspace).toHaveBeenCalledWith(USER_ID, WORKSPACE_ID);
    });

    it("forwards the token user id first when patching", async () => {
        await request(app.getHttpServer())
            .patch(`/workspaces/${WORKSPACE_ID}/preparations/prep-1`)
            .set("Authorization", authHeader)
            .send({ title: "Renamed" })
            .expect(200);

        expect(service.patch).toHaveBeenCalledWith(USER_ID, WORKSPACE_ID, "prep-1", { title: "Renamed" });
    });

    it("rejects a PATCH body with unknown fields (whitelist validation)", async () => {
        await request(app.getHttpServer())
            .patch(`/workspaces/${WORKSPACE_ID}/preparations/prep-1`)
            .set("Authorization", authHeader)
            .send({ title: "Renamed", workspaceId: "someone-else" })
            .expect(400);

        expect(service.patch).not.toHaveBeenCalled();
    });

    it("rejects a PATCH on a workspace id that is not a UUID", async () => {
        await request(app.getHttpServer())
            .patch("/workspaces/not-a-uuid/preparations/prep-1")
            .set("Authorization", authHeader)
            .send({ title: "Renamed" })
            .expect(400);

        expect(service.patch).not.toHaveBeenCalled();
    });

    it("rejects a create body with unknown fields with 400 (global ValidationPipe, S1)", async () => {
        await request(app.getHttpServer())
            .post(`/workspaces/${WORKSPACE_ID}/preparations`)
            .set("Authorization", authHeader)
            .send({ title: "Briefing", workspaceId: "someone-else" })
            .expect(400);

        expect(service.create).not.toHaveBeenCalled();
    });

    it("rejects a create body without title with 400", async () => {
        await request(app.getHttpServer()).post(`/workspaces/${WORKSPACE_ID}/preparations`).set("Authorization", authHeader).send({}).expect(400);

        expect(service.create).not.toHaveBeenCalled();
    });
});
