import { describe, expect, it } from "vitest";

import { TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";

import { CIPHER_CONTEXTS, getCipherContextKey } from "./cipherContext";
import { isUnreadableField, rememberUnreadableField, restoreUnreadableField, UNREADABLE_FIELD_KEYS } from "./unreadableFields";

const KEY = UNREADABLE_FIELD_KEYS.preparationTitle(TEST_ROW_ID);
const RAW = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";

describe("unreadable fields registry (S8)", () => {
	it("restores the original value while the placeholder is still shown", () => {
		rememberUnreadableField(KEY, { raw: RAW, unreadable: true, value: "Unreadable item" });

		expect(isUnreadableField(KEY, "Unreadable item")).toBe(true);
		expect(restoreUnreadableField(KEY, "Unreadable item")).toBe(RAW);
	});

	it("keeps a value typed by the user", () => {
		rememberUnreadableField(KEY, { raw: RAW, unreadable: true, value: "Unreadable item" });

		expect(isUnreadableField(KEY, "New title")).toBe(false);
		expect(restoreUnreadableField(KEY, "New title")).toBe("New title");
	});

	it("does nothing for readable or unknown fields, and forgets a field once it decrypts again", () => {
		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.workspaceName(TEST_ROW_ID), "Unreadable item")).toBe("Unreadable item");

		rememberUnreadableField(KEY, { raw: RAW, unreadable: true, value: "Unreadable item" });
		rememberUnreadableField(KEY, { raw: "plain", unreadable: false, value: "Unreadable item" });

		expect(restoreUnreadableField(KEY, "Unreadable item")).toBe("Unreadable item");
	});

	it("keys each field separately", () => {
		rememberUnreadableField(UNREADABLE_FIELD_KEYS.fileName(TEST_ROW_ID), { raw: "a", unreadable: true, value: "x" });

		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName(TEST_OTHER_ROW_ID), "x")).toBe("x");
		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.filePath(TEST_ROW_ID), "x")).toBe("x");
		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName(TEST_ROW_ID), "x")).toBe("a");
	});
});

describe("UNREADABLE_FIELD_KEYS", () => {
	it("equals the AAD string of the matching cipher context", () => {
		const id = TEST_ROW_ID;
		const other = TEST_OTHER_ROW_ID;

		expect(UNREADABLE_FIELD_KEYS.colorPanelName(id)).toBe(getCipherContextKey(CIPHER_CONTEXTS.colorPanelName(id)));
		expect(UNREADABLE_FIELD_KEYS.colorSwatchName(id)).toBe(getCipherContextKey(CIPHER_CONTEXTS.colorSwatchName(id)));
		expect(UNREADABLE_FIELD_KEYS.fileName(id)).toBe(getCipherContextKey(CIPHER_CONTEXTS.fileName(id)));
		expect(UNREADABLE_FIELD_KEYS.filePath(id)).toBe(getCipherContextKey(CIPHER_CONTEXTS.filePath(id)));
		expect(UNREADABLE_FIELD_KEYS.occurrenceFilePath(id, other, 3)).toBe(getCipherContextKey(CIPHER_CONTEXTS.occurrenceFilePath(id, other, 3)));
		expect(UNREADABLE_FIELD_KEYS.occurrenceText(id, other, 3)).toBe(getCipherContextKey(CIPHER_CONTEXTS.occurrenceText(id, other, 3)));
		expect(UNREADABLE_FIELD_KEYS.preparationTitle(id)).toBe(getCipherContextKey(CIPHER_CONTEXTS.preparationTitle(id)));
		expect(UNREADABLE_FIELD_KEYS.translation(id, "fr")).toBe(getCipherContextKey(CIPHER_CONTEXTS.translation(id, "fr")));
		expect(UNREADABLE_FIELD_KEYS.workspaceName(id)).toBe(getCipherContextKey(CIPHER_CONTEXTS.workspaceName(id)));
		expect(UNREADABLE_FIELD_KEYS.preparationTitle(id)).toBe(`leonor/enc/v2:Preparation:${id}:title`);
	});

	it("throws on an invalid id, like the context builders", () => {
		expect(() => UNREADABLE_FIELD_KEYS.preparationTitle("prep-1")).toThrow();
		expect(() => UNREADABLE_FIELD_KEYS.translation(TEST_ROW_ID, "fr:x")).toThrow();
		expect(() => UNREADABLE_FIELD_KEYS.occurrenceText(TEST_ROW_ID, TEST_OTHER_ROW_ID, -1)).toThrow();
	});
});
