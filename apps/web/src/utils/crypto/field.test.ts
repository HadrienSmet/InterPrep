// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import {
	importTestKey,
	LEONOR_FIELD_ENVELOPE_V2,
	OTHER_RAW_KEY_HEX,
	PATH_FIELD_ENVELOPE_V2,
	PATH_FIELD_PLAINTEXT,
	TEST_OTHER_ROW_ID,
	TEST_ROW_ID,
	TRANSLATION_FR_ENVELOPE_V2,
	TRANSLATION_FR_PLAINTEXT,
	useFixedIv,
} from "@/test/crypto";

import { CIPHER_CONTEXTS } from "./cipherContext";
import {
	decryptField,
	decryptFieldOrPlaceholder,
	decryptFieldsRecord,
	encryptField,
	encryptFieldsRecord,
	getLockedFieldValue,
	isEncryptedField,
	UnreadableCipherError,
} from "./field";
import { clearUnreadableFields, restoreUnreadableField } from "./unreadableFields";

/** Former unbound envelope ("Leonor" without AAD): only used as an unreadable input */
const V1_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
const TITLE = CIPHER_CONTEXTS.preparationTitle(TEST_ROW_ID);
const PLACEHOLDER = "Unreadable item";

describe("encryptField (pinned envelope enc:v2: + base64url(iv ‖ ciphertext ‖ tag), AAD = location)", () => {
	it("matches the independent vector for \"Leonor\" as a preparation title", async () => {
		useFixedIv();
		const key = await importTestKey();

		expect(await encryptField(key, "Leonor", TITLE)).toBe(LEONOR_FIELD_ENVELOPE_V2);
	});

	it("uses base64url without padding, so an envelope never contains \"/\", \"+\" or \"=\"", async () => {
		useFixedIv();
		const key = await importTestKey();
		const context = CIPHER_CONTEXTS.filePath(TEST_ROW_ID);

		const envelope = await encryptField(key, PATH_FIELD_PLAINTEXT, context);

		expect(envelope).toBe(PATH_FIELD_ENVELOPE_V2);
		expect(envelope.slice("enc:v2:".length)).not.toMatch(/[/+=]/);
		expect(await decryptField(key, envelope, context)).toBe(PATH_FIELD_PLAINTEXT);
	});

	it("uses a fresh IV each time and never leaks the plaintext", async () => {
		const key = await importTestKey();

		const first = await encryptField(key, "Conférence OMS", TITLE);
		const second = await encryptField(key, "Conférence OMS", TITLE);

		expect(first).not.toBe(second);
		expect(first).not.toContain("OMS");
	});

	it("keeps the empty string empty and never encrypts a v2 envelope twice (S8)", async () => {
		const key = await importTestKey();

		expect(await encryptField(key, "", TITLE)).toBe("");
		expect(await encryptField(key, LEONOR_FIELD_ENVELOPE_V2, TITLE)).toBe(LEONOR_FIELD_ENVELOPE_V2);
		expect(await encryptField(key, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.workspaceName(TEST_OTHER_ROW_ID))).toBe(LEONOR_FIELD_ENVELOPE_V2);
	});

	it("encrypts a v1 envelope like any other text (it is not an envelope any more)", async () => {
		const key = await importTestKey();

		const envelope = await encryptField(key, V1_FIELD_ENVELOPE, TITLE);

		expect(isEncryptedField(envelope)).toBe(true);
		expect(await decryptField(key, envelope, TITLE)).toBe(V1_FIELD_ENVELOPE);
	});
});

describe("decryptField", () => {
	it("decrypts the pinned vectors at their own location", async () => {
		const key = await importTestKey();

		expect(await decryptField(key, LEONOR_FIELD_ENVELOPE_V2, TITLE)).toBe("Leonor");
		expect(await decryptField(key, PATH_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.filePath(TEST_ROW_ID))).toBe(PATH_FIELD_PLAINTEXT);
		expect(await decryptField(key, TRANSLATION_FR_ENVELOPE_V2, CIPHER_CONTEXTS.translation(TEST_ROW_ID, "fr"))).toBe(TRANSLATION_FR_PLAINTEXT);
	});

	it("round-trips unicode", async () => {
		const key = await importTestKey();
		const text = "Zusammenarbeit — coopération 合作 🤝";

		expect(await decryptField(key, await encryptField(key, text, TITLE), TITLE)).toBe(text);
	});

	it("fails at another row, column or table, with another key, or when altered", async () => {
		const key = await importTestKey();
		const tamperedChar = LEONOR_FIELD_ENVELOPE_V2[30] === "A" ? "B" : "A";
		const tampered = LEONOR_FIELD_ENVELOPE_V2.slice(0, 30) + tamperedChar + LEONOR_FIELD_ENVELOPE_V2.slice(31);

		await expect(decryptField(key, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.preparationTitle(TEST_OTHER_ROW_ID))).rejects.toThrow();
		await expect(decryptField(key, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.workspaceName(TEST_ROW_ID))).rejects.toThrow();
		await expect(decryptField(key, PATH_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.fileName(TEST_ROW_ID))).rejects.toThrow();
		await expect(decryptField(await importTestKey(OTHER_RAW_KEY_HEX), LEONOR_FIELD_ENVELOPE_V2, TITLE)).rejects.toThrow();
		await expect(decryptField(key, tampered, TITLE)).rejects.toThrow();
	});

	it("refuses anything but a v2 envelope: v1 envelope, {iv, payload} JSON, plaintext", async () => {
		const key = await importTestKey();
		const legacyJson = JSON.stringify({ iv: [1, 2, 3], payload: [4, 5, 6] });

		for (const value of [V1_FIELD_ENVELOPE, legacyJson, "Leonor", "speech.pdf", "/Root/Sub", "enc:v2:short", "enc:v2:", "ENC:V2:" + LEONOR_FIELD_ENVELOPE_V2.slice(7)]) {
			await expect(decryptField(key, value, TITLE)).rejects.toThrow(UnreadableCipherError);
		}
	});

	it("keeps the empty string empty", async () => {
		const key = await importTestKey();

		expect(await decryptField(key, "", TITLE)).toBe("");
	});
});

describe("decryptFieldOrPlaceholder", () => {
	it("gives the readable value, and the placeholder for non-v2 values, other locations and invalid contexts", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);

		expect(await decryptFieldOrPlaceholder(key, LEONOR_FIELD_ENVELOPE_V2, PLACEHOLDER, undefined, TITLE))
			.toEqual({ raw: LEONOR_FIELD_ENVELOPE_V2, unreadable: false, value: "Leonor" });
		expect(await decryptFieldOrPlaceholder(key, "", PLACEHOLDER, undefined, TITLE)).toEqual({ raw: "", unreadable: false, value: "" });
		for (const value of [V1_FIELD_ENVELOPE, JSON.stringify({ iv: [1], payload: [2] }), "Phishing title"]) {
			expect(await decryptFieldOrPlaceholder(key, value, PLACEHOLDER, undefined, TITLE)).toEqual({ raw: value, unreadable: true, value: PLACEHOLDER });
		}
		expect(await decryptFieldOrPlaceholder(key, LEONOR_FIELD_ENVELOPE_V2, PLACEHOLDER, undefined, CIPHER_CONTEXTS.preparationTitle(TEST_OTHER_ROW_ID)))
			.toEqual({ raw: LEONOR_FIELD_ENVELOPE_V2, unreadable: true, value: PLACEHOLDER });
		// Lazy context: a builder error (non-UUID id returned by the API) gives the placeholder instead of throwing
		expect(await decryptFieldOrPlaceholder(key, LEONOR_FIELD_ENVELOPE_V2, PLACEHOLDER, undefined, () => CIPHER_CONTEXTS.preparationTitle("ckv9x2h3k0000")))
			.toEqual({ raw: LEONOR_FIELD_ENVELOPE_V2, unreadable: true, value: PLACEHOLDER });
		expect(await decryptFieldOrPlaceholder(key, LEONOR_FIELD_ENVELOPE_V2, PLACEHOLDER, undefined, () => TITLE))
			.toEqual({ raw: LEONOR_FIELD_ENVELOPE_V2, unreadable: false, value: "Leonor" });
	});

	it("remembers an unreadable value under its field key (S8), and a lazy key that throws gives the placeholder", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		clearUnreadableFields();

		await decryptFieldOrPlaceholder(key, V1_FIELD_ENVELOPE, PLACEHOLDER, "field-key", TITLE);
		expect(restoreUnreadableField("field-key", PLACEHOLDER)).toBe(V1_FIELD_ENVELOPE);

		const throwingKey = () => {
			throw new Error("invalid id");
		};
		expect(await decryptFieldOrPlaceholder(key, LEONOR_FIELD_ENVELOPE_V2, PLACEHOLDER, throwingKey, TITLE))
			.toEqual({ raw: LEONOR_FIELD_ENVELOPE_V2, unreadable: true, value: PLACEHOLDER });
		clearUnreadableFields();
	});
});

describe("isEncryptedField / getLockedFieldValue", () => {
	it("checks the v2 shape only", () => {
		expect(isEncryptedField(LEONOR_FIELD_ENVELOPE_V2)).toBe(true);
		expect(isEncryptedField(V1_FIELD_ENVELOPE)).toBe(false);
		expect(isEncryptedField("speech.pdf")).toBe(false);
		expect(isEncryptedField("enc:v2:abc")).toBe(false);
		expect(isEncryptedField(LEONOR_FIELD_ENVELOPE_V2 + "/x")).toBe(false);
		expect(isEncryptedField(42)).toBe(false);
	});

	it("never shows a value while the session is locked, plaintext included", () => {
		expect(getLockedFieldValue(LEONOR_FIELD_ENVELOPE_V2)).toBe("");
		expect(getLockedFieldValue(V1_FIELD_ENVELOPE)).toBe("");
		expect(getLockedFieldValue("plain")).toBe("");
		expect(getLockedFieldValue("")).toBe("");
	});
});

describe("encryptFieldsRecord / decryptFieldsRecord", () => {
	it("binds each value to its own locale (a fr envelope fails as de) and keeps locale keys in clear", async () => {
		const key = await importTestKey();
		const contextForKey = (locale: string) => CIPHER_CONTEXTS.translation(TEST_ROW_ID, locale);

		const encrypted = await encryptFieldsRecord(key, { en: "climate change", fr: TRANSLATION_FR_PLAINTEXT, de: "" }, contextForKey);

		expect(Object.keys(encrypted)).toEqual(["en", "fr", "de"]);
		expect(isEncryptedField(encrypted.en)).toBe(true);
		expect(encrypted.de).toBe("");
		expect(await decryptFieldsRecord(key, encrypted, contextForKey)).toEqual({ en: "climate change", fr: TRANSLATION_FR_PLAINTEXT, de: "" });
		expect(await decryptFieldsRecord(key, { fr: TRANSLATION_FR_ENVELOPE_V2 }, contextForKey)).toEqual({ fr: TRANSLATION_FR_PLAINTEXT });
		await expect(decryptFieldsRecord(key, { de: TRANSLATION_FR_ENVELOPE_V2 }, contextForKey)).rejects.toThrow();
		await expect(decryptFieldsRecord(key, { fr: "plain" }, contextForKey)).rejects.toThrow(UnreadableCipherError);
		await expect(decryptFieldsRecord(key, { fr: V1_FIELD_ENVELOPE }, contextForKey)).rejects.toThrow(UnreadableCipherError);
	});
});
