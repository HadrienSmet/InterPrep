import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { WorkspaceController } from "./workspace.controller";
import { WorkspaceService } from "./workspace.service";

const USER_ID = "user-1";

describe("WorkspaceController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<WorkspaceService, "create" | "findAll" | "findOne" | "update" | "remove">>;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = {
            create: jest.fn(),
            findAll: jest.fn(),
            findOne: jest.fn(),
            update: jest.fn(),
            remove: jest.fn(),
        };
        app = await createHttpTestApp(WorkspaceController, [{ provide: WorkspaceService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("is protected by JwtAuthGuard at controller level", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, WorkspaceController)).toEqual([JwtAuthGuard]);
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(app.getHttpServer()).get("/workspaces").expect(401);

        expect(service.findAll).not.toHaveBeenCalled();
    });

    it("lists the workspaces of the user identified by the token", async () => {
        service.findAll.mockResolvedValue([]);

        await request(app.getHttpServer()).get("/workspaces").set("Authorization", authHeader).expect(200, []);

        expect(service.findAll).toHaveBeenCalledWith(USER_ID);
    });

    it("forwards the token user id first on GET /workspaces/:id", async () => {
        service.findOne.mockResolvedValue({ id: "ws-1" } as never);

        await request(app.getHttpServer()).get("/workspaces/ws-1").set("Authorization", authHeader).expect(200);

        expect(service.findOne).toHaveBeenCalledWith(USER_ID, "ws-1");
    });

    it("forwards the token user id first on PATCH /workspaces/:id", async () => {
        await request(app.getHttpServer()).patch("/workspaces/ws-1").set("Authorization", authHeader).send({ name: "Renamed" }).expect(200);

        expect(service.update).toHaveBeenCalledWith(USER_ID, "ws-1", { name: "Renamed" });
    });

    it("forwards the token user id first on DELETE /workspaces/:id", async () => {
        await request(app.getHttpServer()).delete("/workspaces/ws-1").set("Authorization", authHeader).expect(200);

        expect(service.remove).toHaveBeenCalledWith(USER_ID, "ws-1");
    });


    describe("validation (global ValidationPipe, S1)", () => {
        // Shapes copied from apps/web/src/modules/workspace (create service + Workspaces view, which PATCHes the whole object)
        const WEB_CREATE_BODY = { languages: ["en", "fr"], name: "UN General Assembly", nativeLanguage: "fr" };
        const WEB_PATCH_BODY = { colorPanelId: null, id: "ws-1", languages: ["en", "fr", "es"], name: "Renamed", nativeLanguage: "fr", userId: USER_ID };

        it("accepts the web create payload", async () => {
            await request(app.getHttpServer()).post("/workspaces").set("Authorization", authHeader).send(WEB_CREATE_BODY).expect(201);

            expect(service.create).toHaveBeenCalledWith(USER_ID, WEB_CREATE_BODY);
        });

        it("rejects a create payload with an unknown field (e.g. userId) with 400", async () => {
            await request(app.getHttpServer()).post("/workspaces").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, userId: "someone-else" }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it("rejects languages that are not strings with 400", async () => {
            await request(app.getHttpServer()).post("/workspaces").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, languages: [1] }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it("accepts the whole workspace object the web sends on PATCH (read-only fields are ignored by the service)", async () => {
            await request(app.getHttpServer()).patch("/workspaces/ws-1").set("Authorization", authHeader).send(WEB_PATCH_BODY).expect(200);

            expect(service.update).toHaveBeenCalledWith(USER_ID, "ws-1", WEB_PATCH_BODY);
        });

        it("rejects a PATCH with an unknown field with 400", async () => {
            await request(app.getHttpServer()).patch("/workspaces/ws-1").set("Authorization", authHeader).send({ name: "x", role: "admin" }).expect(400);

            expect(service.update).not.toHaveBeenCalled();
        });
    });
});
