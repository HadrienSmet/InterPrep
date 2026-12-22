// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
	bytesToHex,
	hexToBytes,
	TEST_RECOVERY_BYTES_HEX,
	TEST_RECOVERY_KEY_FORMATTED,
	TEST_SALT,
	TEST_SALT_RECOVERY_KEY_FORMATTED,
} from "@/test/crypto";

import { formatRecoveryKey, generateRecoveryKey, parseRecoveryKey } from "./recoveryKey";

const RECOVERY_KEY_SHAPE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}-[0-9A-HJKMNP-TV-Z]{2}$/;

describe("formatRecoveryKey", () => {
	it("matches the independent Crockford base32 vectors", () => {
		expect(formatRecoveryKey(hexToBytes(TEST_RECOVERY_BYTES_HEX))).toBe(TEST_RECOVERY_KEY_FORMATTED);
		expect(formatRecoveryKey(TEST_SALT)).toBe(TEST_SALT_RECOVERY_KEY_FORMATTED);
	});

	it("rejects anything but 16 bytes", () => {
		expect(() => formatRecoveryKey(new Uint8Array(15))).toThrow();
		expect(() => formatRecoveryKey(new Uint8Array(17))).toThrow();
	});
});

describe("generateRecoveryKey", () => {
	it("returns 16 random bytes and their 26-symbol form in groups of 4", () => {
		const { bytes, formatted } = generateRecoveryKey();

		expect(bytes).toHaveLength(16);
		expect(formatted).toMatch(RECOVERY_KEY_SHAPE);
		expect(formatted.replace(/-/g, "")).toHaveLength(26);
		expect(formatted).toBe(formatRecoveryKey(bytes));
		expect(generateRecoveryKey().formatted).not.toBe(formatted);
	});
});

describe("parseRecoveryKey", () => {
	it("parses what formatRecoveryKey produced", () => {
		const { bytes, formatted } = generateRecoveryKey();

		expect(parseRecoveryKey(formatted)).toEqual(bytes);
		expect(bytesToHex(parseRecoveryKey(TEST_RECOVERY_KEY_FORMATTED) ?? [])).toBe(TEST_RECOVERY_BYTES_HEX);
	});

	it("accepts lower case, spaces and missing hyphens", () => {
		const expected = hexToBytes(TEST_RECOVERY_BYTES_HEX);

		expect(parseRecoveryKey(TEST_RECOVERY_KEY_FORMATTED.toLowerCase())).toEqual(expected);
		expect(parseRecoveryKey(TEST_RECOVERY_KEY_FORMATTED.replace(/-/g, ""))).toEqual(expected);
		expect(parseRecoveryKey(` ${TEST_RECOVERY_KEY_FORMATTED.replace(/-/g, " ")} `)).toEqual(expected);
	});

	it("reads I and L as 1 and O as 0", () => {
		const withAliases = TEST_SALT_RECOVERY_KEY_FORMATTED.replace(/0/g, "O").replace("1W", "LW");

		expect(parseRecoveryKey(withAliases)).toEqual(TEST_SALT);
		expect(parseRecoveryKey(TEST_SALT_RECOVERY_KEY_FORMATTED.replace("1W", "iW"))).toEqual(TEST_SALT);
	});

	it("rejects 25 or 27 symbols", () => {
		const symbols = TEST_RECOVERY_KEY_FORMATTED.replace(/-/g, "");

		expect(parseRecoveryKey(symbols.slice(0, 25))).toBeNull();
		expect(parseRecoveryKey(`${symbols}0`)).toBeNull();
		expect(parseRecoveryKey("")).toBeNull();
	});

	it("rejects symbols outside the alphabet", () => {
		const symbols = TEST_RECOVERY_KEY_FORMATTED.replace(/-/g, "");

		expect(parseRecoveryKey(`U${symbols.slice(1)}`)).toBeNull();
		expect(parseRecoveryKey(`*${symbols.slice(1)}`)).toBeNull();
		expect(parseRecoveryKey(`é${symbols.slice(1)}`)).toBeNull();
	});

	it("rejects non-zero padding bits in the last symbol", () => {
		// "W" = 11100: the last 2 bits are padding; "X" = 11101 and "Y" = 11110 set them.
		const symbols = TEST_RECOVERY_KEY_FORMATTED.replace(/-/g, "");

		expect(symbols.endsWith("W")).toBe(true);
		expect(parseRecoveryKey(`${symbols.slice(0, -1)}X`)).toBeNull();
		expect(parseRecoveryKey(`${symbols.slice(0, -1)}Y`)).toBeNull();
	});
});
