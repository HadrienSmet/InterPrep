import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { createHttpTestApp } from "../../test-utils/http-app";

import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";

describe("HealthController", () => {
	let app: INestApplication;
	let service: jest.Mocked<Pick<HealthService, "getHealth">>;

	beforeEach(async () => {
		service = { getHealth: jest.fn() };
		app = await createHttpTestApp(HealthController, [{ provide: HealthService, useValue: service }]);
	});

	afterEach(async () => {
		await app.close();
	});

	it("answers anonymous requests without a CSRF header with the service result", async () => {
		service.getHealth.mockReturnValue({ status: "ok", version: "abc1234" });

		expect(Reflect.getMetadata(GUARDS_METADATA, HealthController)).toBeUndefined();
		await request(app.getHttpServer()).get("/health").expect(200, { status: "ok", version: "abc1234" });
		expect(service.getHealth).toHaveBeenCalledTimes(1);
	});
});
