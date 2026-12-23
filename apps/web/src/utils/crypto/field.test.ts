// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import {
	importTestKey,
	LEONOR_FIELD_ENVELOPE,
	LEONOR_FIELD_ENVELOPE_V2,
	OTHER_RAW_KEY_HEX,
	PATH_FIELD_ENVELOPE,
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
	isEncryptedFieldV2,
	isLegacyPlaintextField,
	UnreadableCipherError,
} from "./field";

describe("encryptField (pinned envelope enc:v1: + base64url(iv ‖ ciphertext ‖ tag))", () => {
	it("matches the independent vector for \"Leonor\"", async () => {
		useFixedIv();
		const key = await importTestKey();

		expect(await encryptField(key, "Leonor")).toBe(LEONOR_FIELD_ENVELOPE);
	});

	it("uses base64url without padding, so an envelope never contains \"/\", \"+\" or \"=\"", async () => {
		useFixedIv();
		const key = await importTestKey();

		const envelope = await encryptField(key, PATH_FIELD_PLAINTEXT);

		expect(envelope).toBe(PATH_FIELD_ENVELOPE);
		expect(envelope.slice("enc:v1:".length)).not.toMatch(/[/+=]/);
	});

	it("uses a fresh IV each time and never leaks the plaintext", async () => {
		const key = await importTestKey();

		const first = await encryptField(key, "Conférence OMS");
		const second = await encryptField(key, "Conférence OMS");

		expect(first).not.toBe(second);
		expect(first).not.toContain("OMS");
	});

	it("keeps the empty string empty and never encrypts an envelope twice", async () => {
		const key = await importTestKey();

		expect(await encryptField(key, "")).toBe("");
		expect(await encryptField(key, LEONOR_FIELD_ENVELOPE)).toBe(LEONOR_FIELD_ENVELOPE);
	});
});

describe("decryptField", () => {
	it("decrypts the pinned vectors", async () => {
		const key = await importTestKey();

		expect(await decryptField(key, LEONOR_FIELD_ENVELOPE)).toBe("Leonor");
		expect(await decryptField(key, PATH_FIELD_ENVELOPE)).toBe(PATH_FIELD_PLAINTEXT);
	});

	it("returns legacy plaintext values unchanged", async () => {
		const key = await importTestKey();

		for (const legacy of ["", "speech.pdf", "/Root/Sub", "enc:v1:", "enc:v1:short", "ENC:V1:" + LEONOR_FIELD_ENVELOPE.slice(7), "Titre: enc:v1:x"]) {
			expect(await decryptField(key, legacy)).toBe(legacy);
		}
	});

	it("round-trips unicode", async () => {
		const key = await importTestKey();
		const text = "Zusammenarbeit — coopération 合作 🤝";

		expect(await decryptField(key, await encryptField(key, text))).toBe(text);
	});

	it("rejects an envelope encrypted with another key or altered", async () => {
		const key = await importTestKey();
		const envelope = await encryptField(key, "secret");
		const tamperedChar = envelope[30] === "A" ? "B" : "A";
		const tampered = envelope.slice(0, 30) + tamperedChar + envelope.slice(31);

		await expect(decryptField(await importTestKey(OTHER_RAW_KEY_HEX), envelope)).rejects.toThrow();
		await expect(decryptField(key, tampered)).rejects.toThrow();
	});
});

describe("isEncryptedField / isLegacyPlaintextField", () => {
	it("tells envelopes from legacy values", () => {
		expect(isEncryptedField(LEONOR_FIELD_ENVELOPE)).toBe(true);
		expect(isEncryptedField("speech.pdf")).toBe(false);
		expect(isEncryptedField("enc:v1:abc")).toBe(false);
		expect(isEncryptedField(LEONOR_FIELD_ENVELOPE + "/x")).toBe(false);
		expect(isEncryptedField(42)).toBe(false);
		expect(isLegacyPlaintextField("speech.pdf")).toBe(true);
		expect(isLegacyPlaintextField("")).toBe(false);
		expect(isLegacyPlaintextField(LEONOR_FIELD_ENVELOPE)).toBe(false);
	});

	it("hides envelopes while the session is locked", () => {
		expect(getLockedFieldValue(LEONOR_FIELD_ENVELOPE)).toBe("");
		expect(getLockedFieldValue("Legacy name")).toBe("Legacy name");
	});
});

describe("encryptFieldsRecord / decryptFieldsRecord", () => {
	it("encrypts values only, keeps locale keys, and reads mixed legacy/encrypted maps", async () => {
		const key = await importTestKey();

		const encrypted = await encryptFieldsRecord(key, { en: "climate change", fr: "" });

		expect(Object.keys(encrypted)).toEqual(["en", "fr"]);
		expect(isEncryptedField(encrypted.en)).toBe(true);
		expect(encrypted.fr).toBe("");
		expect(await decryptFieldsRecord(key, { ...encrypted, de: "Klimawandel" })).toEqual({ en: "climate change", fr: "", de: "Klimawandel" });
	});
});

describe("bound fields (enc:v2:, AAD = location)", () => {
	const TITLE = CIPHER_CONTEXTS.preparationTitle(TEST_ROW_ID);
	const PLACEHOLDER = "Unreadable item";

	it("matches the independent vector for \"Leonor\" as a preparation title", async () => {
		useFixedIv();
		const key = await importTestKey();

		expect(await encryptField(key, "Leonor", TITLE)).toBe(LEONOR_FIELD_ENVELOPE_V2);
	});

	it("decrypts the pinned vectors at their own location", async () => {
		const key = await importTestKey();

		expect(await decryptField(key, LEONOR_FIELD_ENVELOPE_V2, TITLE)).toBe("Leonor");
		expect(await decryptField(key, PATH_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.filePath(TEST_ROW_ID))).toBe(PATH_FIELD_PLAINTEXT);
		expect(await decryptField(key, TRANSLATION_FR_ENVELOPE_V2, CIPHER_CONTEXTS.translation(TEST_ROW_ID, "fr"))).toBe(TRANSLATION_FR_PLAINTEXT);
	});

	it("round-trips the non-ASCII path vector (base64url, no \"/\")", async () => {
		useFixedIv();
		const key = await importTestKey();
		const context = CIPHER_CONTEXTS.filePath(TEST_ROW_ID);

		const envelope = await encryptField(key, PATH_FIELD_PLAINTEXT, context);

		expect(envelope).toBe(PATH_FIELD_ENVELOPE_V2);
		expect(envelope.slice("enc:v2:".length)).not.toMatch(/[/+=]/);
		expect(await decryptField(key, envelope, context)).toBe(PATH_FIELD_PLAINTEXT);
	});

	it("fails at another row, column, table or without context", async () => {
		const key = await importTestKey();

		await expect(decryptField(key, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.preparationTitle(TEST_OTHER_ROW_ID))).rejects.toThrow();
		await expect(decryptField(key, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.workspaceName(TEST_ROW_ID))).rejects.toThrow();
		await expect(decryptField(key, PATH_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.fileName(TEST_ROW_ID))).rejects.toThrow();
		await expect(decryptField(await importTestKey(OTHER_RAW_KEY_HEX), LEONOR_FIELD_ENVELOPE_V2, TITLE)).rejects.toThrow();
		// Without context the v2 envelope is not decrypted (transitional v1 path)
		expect(await decryptField(key, LEONOR_FIELD_ENVELOPE_V2)).toBe(LEONOR_FIELD_ENVELOPE_V2);
	});

	it("refuses anything but a v2 envelope: v1 envelope, {iv, payload} JSON, plaintext", async () => {
		const key = await importTestKey();
		const legacyJson = JSON.stringify({ iv: [1, 2, 3], payload: [4, 5, 6] });

		for (const value of [LEONOR_FIELD_ENVELOPE, legacyJson, "Leonor", "enc:v2:short"]) {
			await expect(decryptField(key, value, TITLE)).rejects.toThrow(UnreadableCipherError);
		}
	});

	it("keeps the empty string empty and never encrypts a v2 envelope twice (S8)", async () => {
		const key = await importTestKey();

		expect(await encryptField(key, "", TITLE)).toBe("");
		expect(await decryptField(key, "", TITLE)).toBe("");
		expect(await encryptField(key, LEONOR_FIELD_ENVELOPE_V2, TITLE)).toBe(LEONOR_FIELD_ENVELOPE_V2);
		expect(await encryptField(key, LEONOR_FIELD_ENVELOPE_V2, CIPHER_CONTEXTS.workspaceName(TEST_OTHER_ROW_ID))).toBe(LEONOR_FIELD_ENVELOPE_V2);
	});

	it("decryptFieldOrPlaceholder: readable value, and placeholder for non-v2 values, other locations and invalid contexts", async () => {
		const key = await importTestKey();
		vi.spyOn(console, "error").mockImplementation(() => undefined);

		expect(await decryptFieldOrPlaceholder(key, LEONOR_FIELD_ENVELOPE_V2, PLACEHOLDER, undefined, TITLE))
			.toEqual({ raw: LEONOR_FIELD_ENVELOPE_V2, unreadable: false, value: "Leonor" });
		expect(await decryptFieldOrPlaceholder(key, "", PLACEHOLDER, undefined, TITLE)).toEqual({ raw: "", unreadable: false, value: "" });
		for (const value of [LEONOR_FIELD_ENVELOPE, JSON.stringify({ iv: [1], payload: [2] }), "Phishing title"]) {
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

	it("isEncryptedFieldV2 checks the shape only; v2 envelopes are hidden while locked and never legacy plaintext", () => {
		expect(isEncryptedFieldV2(LEONOR_FIELD_ENVELOPE_V2)).toBe(true);
		expect(isEncryptedFieldV2(LEONOR_FIELD_ENVELOPE)).toBe(false);
		expect(isEncryptedFieldV2("enc:v2:abc")).toBe(false);
		expect(isEncryptedFieldV2(LEONOR_FIELD_ENVELOPE_V2 + "/x")).toBe(false);
		expect(isEncryptedField(LEONOR_FIELD_ENVELOPE_V2)).toBe(false);
		expect(getLockedFieldValue(LEONOR_FIELD_ENVELOPE_V2)).toBe("");
		expect(isLegacyPlaintextField(LEONOR_FIELD_ENVELOPE_V2)).toBe(false);
	});

	it("records: each value bound to its own locale (a fr envelope fails as de)", async () => {
		const key = await importTestKey();
		const contextForKey = (locale: string) => CIPHER_CONTEXTS.translation(TEST_ROW_ID, locale);

		const encrypted = await encryptFieldsRecord(key, { en: "climate change", fr: TRANSLATION_FR_PLAINTEXT, de: "" }, contextForKey);

		expect(Object.keys(encrypted)).toEqual(["en", "fr", "de"]);
		expect(isEncryptedFieldV2(encrypted.en)).toBe(true);
		expect(encrypted.de).toBe("");
		expect(await decryptFieldsRecord(key, encrypted, contextForKey)).toEqual({ en: "climate change", fr: TRANSLATION_FR_PLAINTEXT, de: "" });
		expect(await decryptFieldsRecord(key, { fr: TRANSLATION_FR_ENVELOPE_V2 }, contextForKey)).toEqual({ fr: TRANSLATION_FR_PLAINTEXT });
		await expect(decryptFieldsRecord(key, { de: TRANSLATION_FR_ENVELOPE_V2 }, contextForKey)).rejects.toThrow();
		await expect(decryptFieldsRecord(key, { fr: "plain" }, contextForKey)).rejects.toThrow(UnreadableCipherError);
	});
});
