import { readCookie } from "./cookies";

describe("readCookie", () => {
	it("returns undefined without a Cookie header", () => {
		expect(readCookie(undefined, "refresh_token")).toBeUndefined();
		expect(readCookie("", "refresh_token")).toBeUndefined();
	});

	it("finds a cookie among several, ignoring surrounding spaces", () => {
		expect(readCookie("theme=dark;  refresh_token=abc.def.ghi ; other=1", "refresh_token")).toBe("abc.def.ghi");
	});

	it("does not match a cookie whose name only contains the requested name", () => {
		expect(readCookie("old_refresh_token=nope; refresh_token_v2=nope", "refresh_token")).toBeUndefined();
	});

	it("keeps '=' characters inside the value", () => {
		expect(readCookie("data=a=b==", "data")).toBe("a=b==");
	});

	it("URI-decodes the value like Express res.cookie() encodes it, and strips quotes", () => {
		expect(readCookie("name=a%20b", "name")).toBe("a b");
		expect(readCookie("name=\"quoted\"", "name")).toBe("quoted");
	});

	it("returns the raw value when it is not valid URI encoding", () => {
		expect(readCookie("name=%E0%A4%A", "name")).toBe("%E0%A4%A");
	});

	it("treats an empty value as missing and skips malformed pairs", () => {
		expect(readCookie("refresh_token=", "refresh_token")).toBeUndefined();
		expect(readCookie("garbage; refresh_token=t", "refresh_token")).toBe("t");
	});
});
