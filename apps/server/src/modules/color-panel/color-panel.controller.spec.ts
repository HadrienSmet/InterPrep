import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { ColorPanelController } from "./color-panel.controller";
import { ColorPanelService } from "./color-panel.service";

const USER_ID = "user-1";
const PANEL_ID = "6f1c1f3e-6a7b-4c84-9d6a-1c1b5b0f2a11";
const SWATCH_ID = "0b6f2d1a-3c4e-4f5a-8b9c-1d2e3f4a5b6c";
const NEW_SWATCH_ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const NAME = `enc:v2:${"A".repeat(40)}`;
const RED = `enc:v2:${"R".repeat(40)}`;
const BLUE = `enc:v2:${"B".repeat(40)}`;
// Plaintext, a legacy v1 envelope, a v2 prefix without a valid body
const INVALID_NAMES = ["Default", `enc:v1:${"A".repeat(40)}`, "enc:v2:short", 42];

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
        ["POST /color-panels", "create", () => request(app.getHttpServer()).post("/color-panels").send({ id: PANEL_ID, name: NAME, colors: [] }), [{ id: PANEL_ID, name: NAME, colors: [] }]],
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
        const WEB_CREATE_BODY = { id: PANEL_ID, name: NAME, colors: [{ id: SWATCH_ID, value: "rgb(230,0,0)", name: RED }] };
        const WEB_PATCH_BODY = {
            id: PANEL_ID,
            name: NAME,
            userId: USER_ID,
            colors: [
                { id: SWATCH_ID, name: RED, panelId: PANEL_ID, value: "rgb(230,0,0)" },
                { id: NEW_SWATCH_ID, name: BLUE, value: "rgb(0,0,230)" },
            ],
        };

        it("accepts the web create payload", async () => {
            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send(WEB_CREATE_BODY).expect(201);

            expect(service.create).toHaveBeenCalledWith(USER_ID, WEB_CREATE_BODY);
        });

        it("accepts the panel object the web sends back on PATCH", async () => {
            await request(app.getHttpServer()).patch(`/color-panels/${PANEL_ID}`).set("Authorization", authHeader).send(WEB_PATCH_BODY).expect(200);

            expect(service.update).toHaveBeenCalledWith(USER_ID, PANEL_ID, WEB_PATCH_BODY);
        });

        it("accepts empty names (never encrypted)", async () => {
            const body = { ...WEB_CREATE_BODY, name: "", colors: [{ ...WEB_CREATE_BODY.colors[0], name: "" }] };

            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send(body).expect(201);

            expect(service.create).toHaveBeenCalledWith(USER_ID, body);
        });

        it("rejects a create payload without panel id with 400", async () => {
            const { id: _id, ...withoutId } = WEB_CREATE_BODY;

            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send(withoutId).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it.each(["panel-1", PANEL_ID.toUpperCase()])("rejects a create payload whose panel id is not a lowercase UUID v4 (%p) with 400", async (id) => {
            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, id }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it.each([
            ["without id", { value: "rgb(230,0,0)", name: RED }],
            ["with an id that is not a UUID v4", { id: "swatch-1", value: "rgb(230,0,0)", name: RED }],
        ])("rejects a created colour %s with 400", async (_, color) => {
            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, colors: [color] }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it.each([
            ["without id", { name: BLUE, value: "rgb(0,0,230)" }],
            ["with an id that is not a UUID v4", { id: "swatch-1", name: BLUE, value: "rgb(0,0,230)" }],
        ])("rejects a PATCH colour %s with 400", async (_, color) => {
            await request(app.getHttpServer()).patch(`/color-panels/${PANEL_ID}`).set("Authorization", authHeader).send({ ...WEB_PATCH_BODY, colors: [color] }).expect(400);

            expect(service.update).not.toHaveBeenCalled();
        });

        it.each(INVALID_NAMES)("rejects a panel or colour name that is not an enc:v2: envelope (%p) with 400 on POST and PATCH", async (name) => {
            const server = app.getHttpServer();
            await request(server).post("/color-panels").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, name }).expect(400);
            await request(server).post("/color-panels").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, colors: [{ ...WEB_CREATE_BODY.colors[0], name }] }).expect(400);
            await request(server).patch(`/color-panels/${PANEL_ID}`).set("Authorization", authHeader).send({ ...WEB_PATCH_BODY, name }).expect(400);
            await request(server).patch(`/color-panels/${PANEL_ID}`).set("Authorization", authHeader).send({ ...WEB_PATCH_BODY, colors: [{ ...WEB_PATCH_BODY.colors[0], name }] }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
            expect(service.update).not.toHaveBeenCalled();
        });

        it("rejects an unknown field inside a color with 400", async () => {
            await request(app.getHttpServer())
                .post("/color-panels")
                .set("Authorization", authHeader)
                .send({ ...WEB_CREATE_BODY, colors: [{ ...WEB_CREATE_BODY.colors[0], owner: "x" }] })
                .expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });

        it("rejects a color without value with 400", async () => {
            await request(app.getHttpServer()).post("/color-panels").set("Authorization", authHeader).send({ ...WEB_CREATE_BODY, colors: [{ id: SWATCH_ID, name: RED }] }).expect(400);

            expect(service.create).not.toHaveBeenCalled();
        });
    });
});
