import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

import { ENCRYPTED_VALUE_PREFIX, IsEncryptedValue, isEncryptedEnvelope, isEncryptedValue, IsEncryptedValuesRecord } from "./envelope";

/** A well-formed v2 envelope of a plaintext of `plaintextLength` bytes (iv 12 + tag 16 + ciphertext) */
const buildEnvelope = (plaintextLength: number): string => {
	return ENCRYPTED_VALUE_PREFIX + Buffer.alloc(28 + plaintextLength, 7).toString("base64url");
};

class SampleValueDto {
	@IsEncryptedValue()
	readonly title!: string;
}

class SampleRecordDto {
	@IsEncryptedValuesRecord()
	readonly translations!: Record<string, string>;
}

describe("isEncryptedEnvelope / isEncryptedValue", () => {
	it("accepts \"\" as a value but not as an envelope", () => {
		expect(isEncryptedValue("")).toBe(true);
		expect(isEncryptedEnvelope("")).toBe(false);
	});

	it.each([0, 1, 2, 3, 5, 100])("accepts a real v2 envelope of a %i-byte plaintext", (plaintextLength) => {
		const envelope = buildEnvelope(plaintextLength);

		expect(isEncryptedEnvelope(envelope)).toBe(true);
		expect(isEncryptedValue(envelope)).toBe(true);
	});

	it("accepts the shortest possible envelope (38-char body)", () => {
		expect(buildEnvelope(0)).toHaveLength(ENCRYPTED_VALUE_PREFIX.length + 38);
		expect(isEncryptedEnvelope(buildEnvelope(0))).toBe(true);
	});

	it.each([
		["a v1 envelope", "enc:v1:" + Buffer.alloc(40).toString("base64url")],
		["plaintext", "My preparation"],
		["an {iv, payload} JSON", JSON.stringify({ iv: [1, 2, 3], payload: [4, 5, 6] })],
		["a 37-char body", ENCRYPTED_VALUE_PREFIX + "A".repeat(37)],
		["a body whose length is ≡ 1 (mod 4)", ENCRYPTED_VALUE_PREFIX + "A".repeat(41)],
		["an empty body", ENCRYPTED_VALUE_PREFIX],
		["a \"/\" in the body", ENCRYPTED_VALUE_PREFIX + "A".repeat(39) + "/"],
		["a \"+\" in the body", ENCRYPTED_VALUE_PREFIX + "A".repeat(39) + "+"],
		["padding", ENCRYPTED_VALUE_PREFIX + "A".repeat(38) + "=="],
		["an uppercase prefix", "ENC:V2:" + Buffer.alloc(40).toString("base64url")],
		["a trailing newline", buildEnvelope(4) + "\n"],
	])("refuses %s", (_label, value) => {
		expect(isEncryptedEnvelope(value)).toBe(false);
		expect(isEncryptedValue(value)).toBe(false);
	});

	it.each([null, undefined, 42, {}, [buildEnvelope(4)]])("refuses the non-string %p", (value) => {
		expect(isEncryptedEnvelope(value)).toBe(false);
		expect(isEncryptedValue(value)).toBe(false);
	});
});

describe("@IsEncryptedValue", () => {
	const validateSample = async (body: Record<string, unknown>) => validate(plainToInstance(SampleValueDto, body));

	it.each([["\"\"", ""], ["a v2 envelope", buildEnvelope(10)]])("accepts %s", async (_label, title) => {
		await expect(validateSample({ title })).resolves.toHaveLength(0);
	});

	it("refuses plaintext without echoing it", async () => {
		const errors = await validateSample({ title: "Confidential summit" });

		expect(errors).toHaveLength(1);
		expect(errors[0].constraints).toEqual({ isEncryptedValue: "title must be an enc:v2: envelope" });
		expect(JSON.stringify(errors[0].constraints)).not.toContain("Confidential summit");
	});

	it("refuses a missing value", async () => {
		await expect(validateSample({})).resolves.toHaveLength(1);
	});
});

describe("@IsEncryptedValuesRecord", () => {
	const validateSample = async (body: Record<string, unknown>) => validate(plainToInstance(SampleRecordDto, body));

	it("accepts a record whose every value is \"\" or a v2 envelope", async () => {
		await expect(validateSample({ translations: { en: buildEnvelope(5), fr: "" } })).resolves.toHaveLength(0);
	});

	it("accepts an empty record", async () => {
		await expect(validateSample({ translations: {} })).resolves.toHaveLength(0);
	});

	it("refuses a record with one plaintext value without echoing it", async () => {
		const errors = await validateSample({ translations: { en: buildEnvelope(5), fr: "Sommet confidentiel" } });

		expect(errors).toHaveLength(1);
		expect(errors[0].constraints).toEqual({ isEncryptedValuesRecord: "translations must be an enc:v2: envelope" });
		expect(JSON.stringify(errors[0].constraints)).not.toContain("Sommet confidentiel");
	});

	it.each([["a string", buildEnvelope(5)], ["an array", [buildEnvelope(5)]], ["null", null], ["a number", 3]])("refuses %s", async (_label, translations) => {
		await expect(validateSample({ translations })).resolves.toHaveLength(1);
	});
});
