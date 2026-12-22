import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { createHttpTestApp } from "../../test-utils/http-app";

import { PrismaService } from "../prisma";

import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";

const VERSION = "abc123";

type HealthServiceMock = {
	readonly version: string;
	readonly check: jest.Mock<Promise<{ readonly ok: boolean }>>;
};

describe("HealthController", () => {
	let app: INestApplication;
	let service: HealthServiceMock;

	beforeEach(async () => {
		service = { version: VERSION, check: jest.fn().mockResolvedValue({ ok: true }) };
		app = await createHttpTestApp(HealthController, [{ provide: HealthService, useValue: service }]);
	});

	afterEach(async () => {
		await app.close();
	});

	it("has no guard (public, no CSRF header required)", () => {
		expect(Reflect.getMetadata(GUARDS_METADATA, HealthController)).toBeUndefined();
		expect(Reflect.getMetadata(GUARDS_METADATA, HealthController.prototype.getHealth)).toBeUndefined();
	});

	it("answers 200 with the version when every check passes, without auth nor CSRF header", async () => {
		const response = await request(app.getHttpServer()).get("/health").expect(200);

		expect(response.body).toEqual({ status: "ok", version: VERSION });
		expect(response.headers["cache-control"]).toBe("no-store");
	});

	it("answers 503 with the version when a check fails", async () => {
		service.check.mockResolvedValue({ ok: false });

		const response = await request(app.getHttpServer()).get("/health").expect(503);

		expect(response.body).toEqual({ status: "error", version: VERSION });
		expect(response.headers["cache-control"]).toBe("no-store");
	});

	describe("with the real HealthService", () => {
		const DATABASE_ERROR = "Can't reach database server at secret-db.internal:5432 (postgresql://user:password@secret-db.internal)";
		const REDIS_ERROR = "connect ECONNREFUSED secret-redis.internal:6379";

		let realApp: INestApplication;
		let prismaMock: { readonly $queryRaw: jest.Mock<Promise<unknown>> };
		let redisMock: { readonly ping: jest.Mock<Promise<string>> };

		beforeEach(async () => {
			process.env.APP_VERSION = VERSION;
			prismaMock = { $queryRaw: jest.fn().mockResolvedValue([]) };
			redisMock = { ping: jest.fn().mockResolvedValue("PONG") };
			realApp = await createHttpTestApp(HealthController, [HealthService, { provide: PrismaService, useValue: prismaMock }, { provide: "REDIS", useValue: redisMock }]);
		});

		afterEach(async () => {
			await realApp.close();
			delete process.env.APP_VERSION;
		});

		it("answers 200 when Prisma and Redis answer", async () => {
			const response = await request(realApp.getHttpServer()).get("/health").expect(200);

			expect(response.body).toEqual({ status: "ok", version: VERSION });
		});

		it.each([
			["Prisma rejects", () => prismaMock.$queryRaw.mockRejectedValue(new Error(DATABASE_ERROR))],
			["Redis rejects", () => redisMock.ping.mockRejectedValue(new Error(REDIS_ERROR))],
		])("answers 503 without any error detail when %s", async (_, makeCheckFail) => {
			makeCheckFail();

			const response = await request(realApp.getHttpServer()).get("/health").expect(503);

			expect(response.body).toEqual({ status: "error", version: VERSION });
			expect(response.text).not.toContain("secret");
			expect(response.text).not.toContain("ECONNREFUSED");
		});
	});
});
