import { randomUUID } from "crypto";

import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

import { CLIENT_ID_PATTERN, ID_CONFLICT_ERROR, IsClientId, isClientId, isUniqueViolation } from "./client-id";

class SampleDto {
	@IsClientId()
	readonly id!: string;
}

const validateSample = async (body: Record<string, unknown>) => validate(plainToInstance(SampleDto, body));

describe("isClientId", () => {
	it("accepts the ids produced by crypto.randomUUID()", () => {
		for (let attempt = 0; attempt < 20; attempt++) {
			expect(isClientId(randomUUID())).toBe(true);
		}
	});

	it.each([
		["an uppercase UUID v4", "3F0C1B2A-4D5E-4F60-8A1B-2C3D4E5F6A7B"],
		["a UUID v1", "3f0c1b2a-4d5e-11f0-8a1b-2c3d4e5f6a7b"],
		["a UUID v7", "01890a5d-ac96-774b-bcce-b302099a8057"],
		["a wrong variant nibble", "3f0c1b2a-4d5e-4f60-ca1b-2c3d4e5f6a7b"],
		["a cuid", "clx2k9z0a0000qz8h3b2c4d5e"],
		["an empty string", ""],
		["a UUID with surrounding spaces", " 3f0c1b2a-4d5e-4f60-8a1b-2c3d4e5f6a7b "],
	])("refuses %s", (_label, value) => {
		expect(isClientId(value)).toBe(false);
	});

	it.each([null, undefined, 42, {}, ["3f0c1b2a-4d5e-4f60-8a1b-2c3d4e5f6a7b"]])("refuses the non-string %p", (value) => {
		expect(isClientId(value)).toBe(false);
	});

	it("exposes the pattern of the API contract", () => {
		expect(CLIENT_ID_PATTERN.source).toBe("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$");
	});
});

describe("@IsClientId", () => {
	it("accepts a UUID v4", async () => {
		await expect(validateSample({ id: randomUUID() })).resolves.toHaveLength(0);
	});

	it("refuses an invalid id without echoing it", async () => {
		const errors = await validateSample({ id: "Secret-Not-An-Id" });

		expect(errors).toHaveLength(1);
		expect(errors[0].constraints).toEqual({ isClientId: "id must be a UUID v4" });
		expect(JSON.stringify(errors[0].constraints)).not.toContain("Secret-Not-An-Id");
	});

	it("refuses a missing id", async () => {
		const errors = await validateSample({});

		expect(errors).toHaveLength(1);
		expect(errors[0].property).toBe("id");
	});
});

describe("isUniqueViolation", () => {
	it("detects a Prisma P2002 error", () => {
		expect(isUniqueViolation({ code: "P2002" })).toBe(true);
		expect(isUniqueViolation(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }))).toBe(true);
	});

	it.each([{ code: "P2025" }, { code: 2002 }, null, undefined, "P2002", new Error("P2002")])("ignores %p", (error) => {
		expect(isUniqueViolation(error)).toBe(false);
	});

	it("uses the snake_case conflict code", () => {
		expect(ID_CONFLICT_ERROR).toBe("id_conflict");
	});
});
