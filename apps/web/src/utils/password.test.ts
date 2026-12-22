import { describe, expect, it } from "vitest";

import { checkPasswordPolicy } from "./password";

const EMAIL = "interpreter@mail.com";

describe("checkPasswordPolicy", () => {
	it("rejects 11 characters", () => {
		expect(checkPasswordPolicy("a".repeat(11), EMAIL)).toBe("password_too_short");
	});

	it("accepts 12 and 128 characters", () => {
		expect(checkPasswordPolicy("a".repeat(12), EMAIL)).toBeNull();
		expect(checkPasswordPolicy("a".repeat(128), EMAIL)).toBeNull();
	});

	it("rejects 129 characters", () => {
		expect(checkPasswordPolicy("a".repeat(129), EMAIL)).toBe("password_too_long");
	});

	it("counts an emoji as one character (code points, not UTF-16 units)", () => {
		expect(checkPasswordPolicy(`${"a".repeat(10)}🔑`, EMAIL)).toBe("password_too_short");
		expect(checkPasswordPolicy(`${"a".repeat(11)}🔑`, EMAIL)).toBeNull();
		expect(checkPasswordPolicy("🔑".repeat(128), EMAIL)).toBeNull();
		expect(checkPasswordPolicy("🔑".repeat(129), EMAIL)).toBe("password_too_long");
	});

	it("rejects the email as password, whatever the case", () => {
		expect(checkPasswordPolicy(EMAIL, EMAIL)).toBe("password_is_email");
		expect(checkPasswordPolicy("Interpreter@Mail.COM", EMAIL)).toBe("password_is_email");
		expect(checkPasswordPolicy(EMAIL, "INTERPRETER@MAIL.COM")).toBe("password_is_email");
	});

	it("accepts a password that only contains the email", () => {
		expect(checkPasswordPolicy(`${EMAIL}!`, EMAIL)).toBeNull();
	});
});
