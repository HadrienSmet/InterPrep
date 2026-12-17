import { INestApplication, Type } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { PreparationVocabularyController } from "./preparation-vocabulary.controller";
import { VocabularyService } from "./vocabulary.service";
import { WorkspaceVocabularyController } from "./workspace-vocabulary.controller";

const USER_ID = "user-1";
const PREPARATION_URL = "/workspaces/ws-1/preparations/prep-1/vocabulary";

type VocabularyServiceMock = jest.Mocked<Pick<VocabularyService, "listForPreparation" | "listForWorkspace" | "createOne" | "upsertBulk" | "detachFromPreparation" | "addWorkspaceTranslations">>;

const createServiceMock = (): VocabularyServiceMock => ({
    listForPreparation: jest.fn(),
    listForWorkspace: jest.fn(),
    createOne: jest.fn(),
    upsertBulk: jest.fn(),
    detachFromPreparation: jest.fn(),
    addWorkspaceTranslations: jest.fn(),
});

describe.each<[string, Type<unknown>]>([
    ["PreparationVocabularyController", PreparationVocabularyController],
    ["WorkspaceVocabularyController", WorkspaceVocabularyController],
])("%s", (_, controller) => {
    it("is protected by JwtAuthGuard at controller level", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([JwtAuthGuard]);
    });
});

describe("PreparationVocabularyController routes", () => {
    let app: INestApplication;
    let service: VocabularyServiceMock;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = createServiceMock();
        app = await createHttpTestApp(PreparationVocabularyController, [{ provide: VocabularyService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(app.getHttpServer()).get(PREPARATION_URL).expect(401);

        expect(service.listForPreparation).not.toHaveBeenCalled();
    });

    it("forwards the token user id first when listing a preparation's terms", async () => {
        service.listForPreparation.mockResolvedValue([]);

        await request(app.getHttpServer()).get(PREPARATION_URL).set("Authorization", authHeader).expect(200);

        expect(service.listForPreparation).toHaveBeenCalledWith(USER_ID, "ws-1", "prep-1");
    });

    it("forwards the token user id first when creating a term", async () => {
        const body = { colorJson: {}, translations: { fr: "AG" } };

        await request(app.getHttpServer()).post(PREPARATION_URL).set("Authorization", authHeader).send(body).expect(201);

        expect(service.createOne).toHaveBeenCalledWith(USER_ID, "ws-1", "prep-1", body);
    });

    it("forwards the token user id first and unwraps terms on bulk upsert", async () => {
        const terms = [{ colorJson: {}, translations: { fr: "AG" } }];

        await request(app.getHttpServer()).post(`${PREPARATION_URL}/bulk`).set("Authorization", authHeader).send({ terms }).expect(201);

        expect(service.upsertBulk).toHaveBeenCalledWith(USER_ID, "ws-1", "prep-1", terms);
    });

    it("forwards the token user id first when detaching a term", async () => {
        await request(app.getHttpServer()).delete(`${PREPARATION_URL}/term-1`).set("Authorization", authHeader).expect(200);

        expect(service.detachFromPreparation).toHaveBeenCalledWith(USER_ID, "ws-1", "prep-1", "term-1");
    });

    describe("bulk validation (global ValidationPipe, S1 / B7)", () => {
        // Shape copied from apps/web/src/modules/vocabulary/services/postBulk.ts (occurrence text is encrypted JSON)
        const WEB_OCCURRENCE = {
            filePath: "/speeches/a.pdf",
            language: "en",
            pageIndex: 0,
            pdfFileId: "file-1",
            text: "{\"iv\":\"aXY=\",\"payload\":\"cGF5bG9hZA==\"}",
        };
        const WEB_TERM = {
            colorJson: { kind: "PANEL", lastValue: "rgb(230,0,0)", value: "swatch-1" },
            id: "term-1",
            occurrence: WEB_OCCURRENCE,
            translations: { en: "General Assembly", fr: "" },
        };
        const sendBulk = (terms: Array<unknown>) => (
            request(app.getHttpServer()).post(`${PREPARATION_URL}/bulk`).set("Authorization", authHeader).send({ terms })
        );

        it("accepts the web payload, with and without term id", async () => {
            const { id: _id, ...newTerm } = WEB_TERM;

            await sendBulk([WEB_TERM, newTerm]).expect(201);

            expect(service.upsertBulk).toHaveBeenCalledWith(USER_ID, "ws-1", "prep-1", [WEB_TERM, newTerm]);
        });

        it.each([
            ["a non-integer pageIndex", { occurrence: { ...WEB_OCCURRENCE, pageIndex: [0] } }],
            ["a negative pageIndex", { occurrence: { ...WEB_OCCURRENCE, pageIndex: -1 } }],
            ["an occurrence without pdfFileId", { occurrence: { ...WEB_OCCURRENCE, pdfFileId: undefined } }],
            ["an unknown occurrence field", { occurrence: { ...WEB_OCCURRENCE, termId: "x" } }],
            ["the misspelled `occurence` key", { occurrence: undefined, occurence: WEB_OCCURRENCE }],
            ["non-object translations", { translations: "General Assembly" }],
        ])("rejects a term with %s with 400", async (_, override) => {
            await sendBulk([{ ...WEB_TERM, ...override }]).expect(400);

            expect(service.upsertBulk).not.toHaveBeenCalled();
        });

        it("rejects an empty terms array with 400", async () => {
            await sendBulk([]).expect(400);

            expect(service.upsertBulk).not.toHaveBeenCalled();
        });
    });
});

describe("WorkspaceVocabularyController routes", () => {
    let workspaceApp: INestApplication;
    let service: VocabularyServiceMock;
    const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

    beforeEach(async () => {
        service = createServiceMock();
        workspaceApp = await createHttpTestApp(WorkspaceVocabularyController, [{ provide: VocabularyService, useValue: service }]);
    });

    afterEach(async () => {
        await workspaceApp.close();
    });

    it("forwards the token user id first when listing a workspace's terms", async () => {
        service.listForWorkspace.mockResolvedValue([]);

        await request(workspaceApp.getHttpServer()).get("/workspaces/ws-1/vocabulary").set("Authorization", authHeader).expect(200);

        expect(service.listForWorkspace).toHaveBeenCalledWith(USER_ID, "ws-1");
    });

    it("rejects requests without a bearer token with 401", async () => {
        await request(workspaceApp.getHttpServer()).get("/workspaces/ws-1/vocabulary").expect(401);

        expect(service.listForWorkspace).not.toHaveBeenCalled();
    });

    describe("PATCH translations", () => {
        const ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
        const sendTranslations = (body: unknown) => (
            request(workspaceApp.getHttpServer()).patch("/workspaces/ws-1/vocabulary/translations").set("Authorization", authHeader).send(body as object)
        );

        it("forwards the token user id first and unwraps terms", async () => {
            service.addWorkspaceTranslations.mockResolvedValue({ updated: 1, skipped: 0 });
            const terms = [{ id: "term-1", translations: { de: ENVELOPE } }];

            await sendTranslations({ terms }).expect(200);

            expect(service.addWorkspaceTranslations).toHaveBeenCalledWith(USER_ID, "ws-1", terms);
        });

        it.each([
            ["an empty terms array", { terms: [] }],
            ["a term without id", { terms: [{ translations: { de: ENVELOPE } }] }],
            ["non-object translations", { terms: [{ id: "term-1", translations: ENVELOPE }] }],
            ["an unknown field", { terms: [{ id: "term-1", translations: { de: ENVELOPE }, colorJson: {} }] }],
        ])("rejects %s with 400", async (_, body) => {
            await sendTranslations(body).expect(400);

            expect(service.addWorkspaceTranslations).not.toHaveBeenCalled();
        });
    });
});
