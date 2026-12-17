import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { TranslateController } from "./translate.controller";
import { TranslateService } from "./translate.service";

describe("TranslateController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<TranslateService, "translate">>;

    beforeEach(async () => {
        service = { translate: jest.fn() };
        app = await createHttpTestApp(TranslateController, [{ provide: TranslateService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
    });

    it("is protected by JwtAuthGuard so anonymous clients cannot spend the DeepL quota", async () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, TranslateController)).toEqual([JwtAuthGuard]);

        await request(app.getHttpServer()).post("/translate").send({ text: "Hello", origin: "en", targets: ["fr"] }).expect(401);
        expect(service.translate).not.toHaveBeenCalled();
    });

    it("returns the translations for an authenticated user", async () => {
        service.translate.mockResolvedValue({ fr: "Bonjour" });
        const body = { text: "Hello", origin: "en", targets: ["fr"] };

        await request(app.getHttpServer())
            .post("/translate")
            .set("Authorization", `Bearer ${signAccessToken("user-1")}`)
            .send(body)
            .expect(201, { fr: "Bonjour" });

        expect(service.translate).toHaveBeenCalledWith(body);
    });
});
