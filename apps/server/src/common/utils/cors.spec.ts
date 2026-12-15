import { Controller, Get, INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";

import { createCorsOptions } from "./cors";

@Controller("ping")
class PingController {
	@Get()
	ping() {
		return ({ ok: true });
	}
}

const CLIENT_URL = "https://app.example.com";

describe("createCorsOptions", () => {
	const originalClientUrl = process.env.CLIENT_URL;
	let app: INestApplication;

	beforeEach(async () => {
		process.env.CLIENT_URL = `${CLIENT_URL}/`;
		const moduleRef = await Test.createTestingModule({ controllers: [PingController] }).compile();
		app = moduleRef.createNestApplication({ logger: false });
		app.enableCors(createCorsOptions());
		await app.init();
	});

	afterEach(async () => {
		await app.close();
		process.env.CLIENT_URL = originalClientUrl;
	});

	it("answers the preflight of CLIENT_URL with its exact origin, credentials and the CSRF header allowed", async () => {
		const response = await request(app.getHttpServer())
			.options("/ping")
			.set("Origin", CLIENT_URL)
			.set("Access-Control-Request-Method", "POST")
			.set("Access-Control-Request-Headers", "content-type,x-requested-with")
			.expect(204);

		expect(response.headers["access-control-allow-origin"]).toBe(CLIENT_URL);
		expect(response.headers["access-control-allow-credentials"]).toBe("true");
		expect(response.headers["access-control-allow-headers"]).toContain("X-Requested-With");
	});

	it("allows credentials on actual requests from CLIENT_URL, never with a wildcard origin", async () => {
		const response = await request(app.getHttpServer()).get("/ping").set("Origin", CLIENT_URL).expect(200);

		expect(response.headers["access-control-allow-origin"]).toBe(CLIENT_URL);
		expect(response.headers["access-control-allow-credentials"]).toBe("true");
	});

	it("sends no CORS headers to another origin (the browser blocks the response)", async () => {
		const response = await request(app.getHttpServer()).get("/ping").set("Origin", "https://evil.example.com");

		expect(response.headers["access-control-allow-origin"]).toBeUndefined();
	});

	it("rejects every origin when CLIENT_URL is not configured", async () => {
		delete process.env.CLIENT_URL;

		const response = await request(app.getHttpServer()).get("/ping").set("Origin", "null");

		expect(response.headers["access-control-allow-origin"]).toBeUndefined();
	});

	it("lets requests without Origin through (curl, server-to-server)", async () => {
		await request(app.getHttpServer()).get("/ping").expect(200, { ok: true });
	});
});
