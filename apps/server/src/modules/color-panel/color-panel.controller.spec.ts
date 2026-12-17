import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { ColorPanelController } from "./color-panel.controller";
import { ColorPanelService } from "./color-panel.service";

const USER_ID = "user-1";

describe("ColorPanelController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<ColorPanelService, "create" | "findAll" | "findOne" | "update" | "remove">>;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = { create: jest.fn(), findAll: jest.fn(), findOne: jest.fn(), update: jest.fn(), remove: jest.fn() };
        app = await createHttpTestApp(ColorPanelController, [{ provide: ColorPanelService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("is protected by JwtAuthGuard at controller level", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, ColorPanelController)).toEqual([JwtAuthGuard]);
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(app.getHttpServer()).get("/color-panels").expect(401);

        expect(service.findAll).not.toHaveBeenCalled();
    });

    it.each([
        ["POST /color-panels", "create", () => request(app.getHttpServer()).post("/color-panels").send({ name: "P", colors: [] }), [{ name: "P", colors: [] }]],
        ["GET /color-panels", "findAll", () => request(app.getHttpServer()).get("/color-panels"), []],
        ["GET /color-panels/:id", "findOne", () => request(app.getHttpServer()).get("/color-panels/panel-1"), ["panel-1"]],
        ["PATCH /color-panels/:id", "update", () => request(app.getHttpServer()).patch("/color-panels/panel-1").send({ colors: [] }), ["panel-1", { colors: [] }]],
        ["DELETE /color-panels/:id", "remove", () => request(app.getHttpServer()).delete("/color-panels/panel-1"), ["panel-1"]],
    ] as const)("%s forwards the token user id first", async (_, method, sendRequest, expectedArgs) => {
        await sendRequest().set("Authorization", authHeader).expect((response) => expect(response.status).toBeLessThan(300));

        expect(service[method]).toHaveBeenCalledWith(USER_ID, ...expectedArgs);
    });


    describe("validation (global ValidationPipe, S1)", () => {
        // Shapes copied from apps/web/src/modules/colorPanel: ColorPanelForm starts from the panel returned by GET,
        // so PATCH echoes id / userId / colors[].panelId
        const WEB_CREATE_BODY = { name: "Default", colors: [{ value: "rgb(230,0,0)", name: "Red" }] };
        const WEB_PATCH_BODY = {
            id: "panel-1",
            name: "Default",
            userId: USER_ID,
            colors: [
                { id: "swatch-1", name: "Red", panelId: "panel-1", value: "rgb(230,0,0)" },
                { name: "Blue", value: "rgb(0,0,230)" },
            ],
        };

        it("accepts the web create payload", async () => {
            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send(WEB_CREATE_BODY).expect(201);

            expect(service.create).toHaveBeenCalledWith(USER_ID, WEB_CREATE_BODY);
        });

        it("accepts the panel object the web sends back on PATCH", async () => {
            await request(app.getHttpServer()).patch("/color-panels/panel-1").set("Authorization", authHeader).send(WEB_PATCH_BODY).expect(200);

            expect(service.update).toHaveBeenCalledWith(USER_ID, "panel-1", WEB_PATCH_BODY);
        });

        it("rejects an unknown field inside a color with 400", async () => {
            await request(app.getHttpServer())
                .post("/color-panels")
                .set("Authorization", authHeader)
                .send({ name: "Default", colors: [{ name: "Red", value: "rgb(230,0,0)", owner: "x" }] })
                .expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it("rejects a color without value with 400", async () => {
            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send({ name: "Default", colors: [{ name: "Red" }] }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });
    });
});
