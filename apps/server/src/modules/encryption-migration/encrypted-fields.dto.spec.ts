import { Type } from "@nestjs/common";

import { createValidationPipe } from "src/common";

import { CreateColorPanelDto, UpdateColorPanelDto } from "../color-panel/dto";
import { CreatePdfFileDto, PatchPdfFileDto, PatchPdfFilesDto } from "../files/dto";
import { CreatePreparationDto } from "../preparations/dto";
import { UpsertVocabularyBulkDto, UpsertVocabularyTermDto } from "../vocabulary/dto";
import { CreateWorkspaceDto, UpdateWorkspaceDto } from "../workspace/dto";

import { isEncryptedField } from "./encrypted-field";

/** Envelopes as written by the web client (utils/crypto/field.ts), long ones included */
const ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
const LONG_ENVELOPE = `enc:v1:${"A".repeat(4000)}`;
/** Encrypted occurrence text keeps its historical `{iv, payload}` JSON format */
const OCCURRENCE_TEXT = JSON.stringify({ iv: [1, 2, 3], payload: [4, 5, 6] });

const validate = (metatype: Type<unknown>, value: unknown) => (
	createValidationPipe().transform(value, { type: "body", metatype })
);

describe("Existing DTOs accept encrypted field envelopes", () => {
	it.each<[string, Type<unknown>, unknown]>([
		["CreatePreparationDto", CreatePreparationDto, { title: ENVELOPE }],
		["CreateWorkspaceDto", CreateWorkspaceDto, { name: LONG_ENVELOPE, languages: ["en", "fr"], nativeLanguage: "fr" }],
		["UpdateWorkspaceDto", UpdateWorkspaceDto, { name: ENVELOPE }],
		["CreatePdfFileDto", CreatePdfFileDto, { name: ENVELOPE, filePath: LONG_ENVELOPE, s3Key: "pdf/2026-01-01/u/x.pdf", language: "en" }],
		["CreatePdfFileDto (loose file, empty path)", CreatePdfFileDto, { name: ENVELOPE, filePath: "", s3Key: "pdf/k.pdf" }],
		["PatchPdfFileDto", PatchPdfFileDto, { name: ENVELOPE, filePath: ENVELOPE }],
		["PatchPdfFilesDto", PatchPdfFilesDto, { files: [{ id: "f", name: ENVELOPE, filePath: ENVELOPE, language: "en" }] }],
		["UpsertVocabularyTermDto", UpsertVocabularyTermDto, { colorJson: {}, translations: { en: ENVELOPE, fr: "" } }],
		["UpsertVocabularyTermDto with a client id (B22)", UpsertVocabularyTermDto, { clientId: "0d9e2f4a-1b3c-4d5e-8f70-123456789abc", colorJson: {}, translations: { en: ENVELOPE } }],
		["CreateColorPanelDto (S7)", CreateColorPanelDto, { name: ENVELOPE, colors: [{ name: LONG_ENVELOPE, value: "rgb(230,0,0)" }] }],
		["UpdateColorPanelDto (S7)", UpdateColorPanelDto, { name: ENVELOPE, colors: [{ id: "c", name: ENVELOPE, value: "rgb(230,0,0)" }] }],
		["UpsertVocabularyBulkDto", UpsertVocabularyBulkDto, {
			terms: [{
				colorJson: { kind: "INLINE" },
				id: "term-1",
				occurrence: { filePath: ENVELOPE, language: "en", pageIndex: 0, pdfFileId: "f", text: OCCURRENCE_TEXT },
				translations: { en: ENVELOPE, fr: LONG_ENVELOPE },
			}],
		}],
	])("%s", async (_, metatype, body) => {
		await expect(validate(metatype, body)).resolves.toBeInstanceOf(metatype);
	});
});

describe("isEncryptedField (server copy of the web envelope check)", () => {
	it("accepts envelopes and rejects plaintext / malformed values", () => {
		expect(isEncryptedField(ENVELOPE)).toBe(true);
		expect(isEncryptedField(LONG_ENVELOPE)).toBe(true);
		expect(isEncryptedField("speech.pdf")).toBe(false);
		expect(isEncryptedField("enc:v1:short")).toBe(false);
		expect(isEncryptedField(`${ENVELOPE}=`)).toBe(false);
		expect(isEncryptedField(`${ENVELOPE}/`)).toBe(false);
		expect(isEncryptedField(`${ENVELOPE}A`.slice(0, 7 + 45))).toBe(false); // length % 4 === 1 is not base64
		expect(isEncryptedField(42)).toBe(false);
	});
});
