import { describe, expect, it } from "vitest";

import { isUnreadableField, rememberUnreadableField, restoreUnreadableField, UNREADABLE_FIELD_KEYS } from "./unreadableFields";

const KEY = UNREADABLE_FIELD_KEYS.preparationTitle("prep-1");

describe("unreadable fields registry (S8)", () => {
	it("restores the original value while the placeholder is still shown", () => {
		rememberUnreadableField(KEY, { raw: "enc:v1:original", unreadable: true, value: "Unreadable item" });

		expect(isUnreadableField(KEY, "Unreadable item")).toBe(true);
		expect(restoreUnreadableField(KEY, "Unreadable item")).toBe("enc:v1:original");
	});

	it("keeps a value typed by the user", () => {
		rememberUnreadableField(KEY, { raw: "enc:v1:original", unreadable: true, value: "Unreadable item" });

		expect(isUnreadableField(KEY, "New title")).toBe(false);
		expect(restoreUnreadableField(KEY, "New title")).toBe("New title");
	});

	it("does nothing for readable or unknown fields, and forgets a field once it decrypts again", () => {
		expect(restoreUnreadableField(KEY, "Unreadable item")).toBe("Unreadable item");

		rememberUnreadableField(KEY, { raw: "enc:v1:original", unreadable: true, value: "Unreadable item" });
		rememberUnreadableField(KEY, { raw: "enc:v1:other", unreadable: false, value: "Unreadable item" });

		expect(restoreUnreadableField(KEY, "Unreadable item")).toBe("Unreadable item");
	});

	it("keys each field separately", () => {
		rememberUnreadableField(UNREADABLE_FIELD_KEYS.fileName("file-1"), { raw: "enc:v1:a", unreadable: true, value: "x" });

		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName("file-2"), "x")).toBe("x");
		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.filePath("file-1"), "x")).toBe("x");
		expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName("file-1"), "x")).toBe("enc:v1:a");
	});
});
