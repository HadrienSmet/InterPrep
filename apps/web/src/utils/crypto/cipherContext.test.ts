// @vitest-environment node
import { describe, expect, it } from "vitest";

import { TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";

import { buildAad, CIPHER_CONTEXTS, CipherContext, getCipherContextKey } from "./cipherContext";

const ROW = TEST_ROW_ID;
const FILE = TEST_OTHER_ROW_ID;

describe("getCipherContextKey (pinned AAD strings, plan ciphertext-binding §4.2)", () => {
	it.each([
		["workspaceName", CIPHER_CONTEXTS.workspaceName(ROW), `leonor/enc/v2:Workspace:${ROW}:name`],
		["preparationTitle", CIPHER_CONTEXTS.preparationTitle(ROW), `leonor/enc/v2:Preparation:${ROW}:title`],
		["fileName", CIPHER_CONTEXTS.fileName(ROW), `leonor/enc/v2:PdfFile:${ROW}:name`],
		["filePath", CIPHER_CONTEXTS.filePath(ROW), `leonor/enc/v2:PdfFile:${ROW}:filePath`],
		["fileContent", CIPHER_CONTEXTS.fileContent(ROW), `leonor/enc/v2:PdfFile:${ROW}:pdf`],
		["fileActions", CIPHER_CONTEXTS.fileActions(ROW), `leonor/enc/v2:PdfFile:${ROW}:actions`],
		["translation", CIPHER_CONTEXTS.translation(ROW, "fr"), `leonor/enc/v2:VocabularyTerm:${ROW}:translations:fr`],
		["occurrenceText", CIPHER_CONTEXTS.occurrenceText(ROW, FILE, 3), `leonor/enc/v2:VocabularyOccurrence:${ROW}:${FILE}:3:text`],
		["occurrenceFilePath", CIPHER_CONTEXTS.occurrenceFilePath(ROW, FILE, 0), `leonor/enc/v2:VocabularyOccurrence:${ROW}:${FILE}:0:filePath`],
		["colorPanelName", CIPHER_CONTEXTS.colorPanelName(ROW), `leonor/enc/v2:ColorPanel:${ROW}:name`],
		["colorSwatchName", CIPHER_CONTEXTS.colorSwatchName(ROW), `leonor/enc/v2:ColorSwatch:${ROW}:name`],
	])("%s", (_name, context, expected) => {
		expect(getCipherContextKey(context)).toBe(expected);
	});

	it("keeps the exact locale code (case and region)", () => {
		expect(getCipherContextKey(CIPHER_CONTEXTS.translation(ROW, "pt-BR"))).toBe(`leonor/enc/v2:VocabularyTerm:${ROW}:translations:pt-BR`);
	});

	it("renders large page indexes in decimal without leading zeros", () => {
		expect(getCipherContextKey(CIPHER_CONTEXTS.occurrenceText(ROW, FILE, 1200))).toBe(`leonor/enc/v2:VocabularyOccurrence:${ROW}:${FILE}:1200:text`);
	});
});

describe("buildAad", () => {
	it("is the UTF-8 encoding of the AAD string", () => {
		const context = CIPHER_CONTEXTS.preparationTitle(ROW);

		expect(new TextDecoder().decode(buildAad(context))).toBe(`leonor/enc/v2:Preparation:${ROW}:title`);
	});
});

describe("builders refuse ambiguous components", () => {
	it.each([
		["uppercase UUID", ROW.toUpperCase()],
		["UUID v1", "3f0c8d2a-6b1e-1c7d-9a2f-1e5b7c9d0a4b"],
		["UUID v7", "3f0c8d2a-6b1e-7c7d-9a2f-1e5b7c9d0a4b"],
		["wrong variant", "3f0c8d2a-6b1e-4c7d-ca2f-1e5b7c9d0a4b"],
		["cuid", "ckv9x2h3k0000qz8f7d3g5h1j"],
		["empty", ""],
		["colon", `${ROW}:x`],
	])("row id: %s", (_name, id) => {
		expect(() => CIPHER_CONTEXTS.workspaceName(id)).toThrow();
		expect(() => CIPHER_CONTEXTS.translation(id, "fr")).toThrow();
		expect(() => CIPHER_CONTEXTS.occurrenceText(id, FILE, 0)).toThrow();
		expect(() => CIPHER_CONTEXTS.occurrenceText(ROW, id, 0)).toThrow();
	});

	it.each([
		["negative", -1],
		["non-integer", 1.5],
		["unsafe", Number.MAX_SAFE_INTEGER + 1],
		["NaN", Number.NaN],
		["infinite", Number.POSITIVE_INFINITY],
	])("page index: %s", (_name, pageIndex) => {
		expect(() => CIPHER_CONTEXTS.occurrenceText(ROW, FILE, pageIndex)).toThrow();
		expect(() => CIPHER_CONTEXTS.occurrenceFilePath(ROW, FILE, pageIndex)).toThrow();
	});

	it.each([
		["empty", ""],
		["colon", "fr:x"],
		["space", "fr FR"],
		["too long", "a".repeat(36)],
		["non-ASCII", "français"],
	])("locale: %s", (_name, locale) => {
		expect(() => CIPHER_CONTEXTS.translation(ROW, locale)).toThrow();
	});

	it("also refuses a hand-built context with a ':' in any component", () => {
		const valid = CIPHER_CONTEXTS.translation(ROW, "fr");
		const invalid: Array<CipherContext> = [
			{ ...valid, table: "Vocabulary:Term" },
			{ ...valid, column: "translations:fr" },
			{ ...valid, rowKey: [`${ROW}:${FILE}`] },
			{ ...valid, rowKey: [] },
			{ ...valid, locale: "fr:de" },
		];

		for (const context of invalid) {
			expect(() => getCipherContextKey(context)).toThrow();
			expect(() => buildAad(context)).toThrow();
		}
	});
});
