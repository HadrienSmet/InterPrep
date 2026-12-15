import { INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { JwtAuthGuard } from "src/common";

import { createHttpTestApp, signAccessToken } from "../../test-utils/http-app";

import { EncryptionMigrationController } from "./encryption-migration.controller";
import { EncryptionMigrationService } from "./encryption-migration.service";

const USER_ID = "user-1";
const URL = "/encryption-migration/batch";
const ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";

describe("EncryptionMigrationController", () => {
	let app: INestApplication;
	let service: { migrate: jest.Mock };
	const authHeader = `Bearer ${signAccessToken(USER_ID)}`;

	beforeEach(async () => {
		service = { migrate: jest.fn().mockResolvedValue({ updated: 1, skipped: 0 }) };
		app = await createHttpTestApp(EncryptionMigrationController, [{ provide: EncryptionMigrationService, useValue: service }]);
	});

	afterEach(async () => {
		await app.close();
	});

	it("is protected by JwtAuthGuard at controller level", () => {
		expect(Reflect.getMetadata(GUARDS_METADATA, EncryptionMigrationController)).toEqual([JwtAuthGuard]);
	});

	it("rejects requests without a bearer token with 401", async () => {
		await request(app.getHttpServer()).post(URL).send({}).expect(401);

		expect(service.migrate).not.toHaveBeenCalled();
	});

	it("forwards the token user id and the batch, answering 200 with the counts", async () => {
		const body = {
			occurrences: [{ filePath: { from: "/Root/a.pdf", to: ENVELOPE }, pageIndex: 0, pdfFileId: "f", termId: "t" }],
			pdfFiles: [{ id: "f", name: { from: "a.pdf", to: ENVELOPE } }],
			preparations: [{ id: "p", title: { from: "OMS", to: ENVELOPE } }],
			terms: [{ id: "t", translations: { from: { en: "a" }, to: { en: ENVELOPE } } }],
			workspaces: [{ id: "w", name: { from: "Default", to: ENVELOPE } }],
		};

		const response = await request(app.getHttpServer()).post(URL).set("Authorization", authHeader).send(body).expect(200);

		expect(response.body).toEqual({ updated: 1, skipped: 0 });
		expect(service.migrate).toHaveBeenCalledWith(USER_ID, body);
	});

	it.each([
		["a `to` that is not an envelope", { workspaces: [{ id: "w", name: { from: "a", to: "b" } }] }],
		["an envelope containing \"/\" (standard base64)", { workspaces: [{ id: "w", name: { from: "a", to: `${ENVELOPE}/x` } }] }],
		["an empty `from`", { preparations: [{ id: "p", title: { from: "", to: ENVELOPE } }] }],
		["an unknown field", { workspaces: [{ id: "w", name: { from: "a", to: ENVELOPE }, userId: "other" }] }],
		["an unknown list", { users: [] }],
		["a negative page index", { occurrences: [{ filePath: { from: "a", to: ENVELOPE }, pageIndex: -1, pdfFileId: "f", termId: "t" }] }],
		["more than 200 items", { workspaces: Array.from({ length: 201 }, (_, index) => ({ id: `w${index}`, name: { from: "a", to: ENVELOPE } })) }],
	])("rejects %s with 400", async (_, body) => {
		await request(app.getHttpServer()).post(URL).set("Authorization", authHeader).send(body).expect(400);

		expect(service.migrate).not.toHaveBeenCalled();
	});
});
