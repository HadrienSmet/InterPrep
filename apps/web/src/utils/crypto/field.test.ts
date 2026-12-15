// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
	importTestKey,
	LEONOR_FIELD_ENVELOPE,
	OTHER_RAW_KEY_HEX,
	PATH_FIELD_ENVELOPE,
	PATH_FIELD_PLAINTEXT,
	useFixedIv,
} from "@/test/crypto";

import {
	decryptField,
	decryptFieldsRecord,
	encryptField,
	encryptFieldsRecord,
	getLockedFieldValue,
	isEncryptedField,
	isLegacyPlaintextField,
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
