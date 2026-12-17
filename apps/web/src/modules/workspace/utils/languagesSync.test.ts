import { describe, expect, it, vi } from "vitest";

import { importTestKey } from "@/test/crypto";
import { makeVocabularyTerm } from "@/test/fixtures";
import { decryptField, encryptField, isEncryptedField } from "@/utils";

import { fillTranslationsForAddedLanguages, getAddedLanguages, LanguagesSyncServices } from "./languagesSync";

const ok = <T,>(data: T) => ({ success: true as const, data });

const makeServices = (terms: Parameters<typeof ok>[0]) => ({
	getTerms: vi.fn(async () => ok(terms)),
	patchTranslations: vi.fn(async () => ok({ updated: 1, skipped: 0 })),
	translate: vi.fn(async ({ targets, text }: { readonly targets: Array<string>; readonly text: string; }) => (
		ok(Object.fromEntries(targets.map(lang => [lang, `${text} (${lang})`])))
	)),
}) as unknown as LanguagesSyncServices & {
	readonly patchTranslations: ReturnType<typeof vi.fn>;
	readonly translate: ReturnType<typeof vi.fn>;
};

describe("getAddedLanguages", () => {
	it("lists the working and native languages that were not in the workspace", () => {
		expect(getAddedLanguages({ languages: ["en", "fr"], nativeLanguage: "fr" }, { languages: ["en", "de"], nativeLanguage: "it" }))
			.toEqual(["de", "it"]);
	});

	it("keeps the current value of the fields that are not updated", () => {
		expect(getAddedLanguages({ languages: ["en"], nativeLanguage: "fr" }, { name: "Renamed" } as never)).toEqual([]);
		expect(getAddedLanguages({ languages: ["en"], nativeLanguage: "fr" }, { nativeLanguage: "de" })).toEqual(["de"]);
	});
});

describe("fillTranslationsForAddedLanguages", () => {
	it("translates from the decrypted source text and sends only encrypted new values", async () => {
		const userKey = await importTestKey();
		const term = makeVocabularyTerm({
			id: "term-1",
			translations: { en: await encryptField(userKey, "climate change"), fr: await encryptField(userKey, "changement climatique"), de: "" },
		});
		const services = makeServices([term]);

		const sent = await fillTranslationsForAddedLanguages({ addedLanguages: ["de", "it"], services, userKey, workspaceId: "ws-1" });

		expect(sent).toBe(1);
		// Source = language of the oldest occurrence ("en"), only the missing languages are requested
		expect(services.translate).toHaveBeenCalledWith({ origin: "en", targets: ["de", "it"], text: "climate change" });
		const [{ terms, workspaceId }] = services.patchTranslations.mock.calls[0] as [{ terms: Array<{ id: string; translations: Record<string, string> }>; workspaceId: string }];
		expect(workspaceId).toBe("ws-1");
		expect(terms).toHaveLength(1);
		expect(terms[0].id).toBe("term-1");
		expect(Object.keys(terms[0].translations).sort()).toEqual(["de", "it"]);
		expect(Object.values(terms[0].translations).every(isEncryptedField)).toBe(true);
		expect(await decryptField(userKey, terms[0].translations.de)).toBe("climate change (de)");
	});

	it("skips terms already translated, without source text, or that can't be decrypted", async () => {
		const userKey = await importTestKey();
		const services = makeServices([
			makeVocabularyTerm({ id: "done", translations: { en: "x", de: "enc:v1:already" } }),
			makeVocabularyTerm({ id: "empty", translations: { en: "", fr: "" } }),
			makeVocabularyTerm({ id: "unreadable", translations: { en: `enc:v1:${"A".repeat(60)}` } }),
		]);
		vi.spyOn(console, "error").mockImplementation(() => undefined);

		const sent = await fillTranslationsForAddedLanguages({ addedLanguages: ["de"], services, userKey, workspaceId: "ws-1" });

		expect(sent).toBe(0);
		expect(services.translate).not.toHaveBeenCalled();
		expect(services.patchTranslations).not.toHaveBeenCalled();
	});

	it("falls back to any filled translation and keeps legacy plaintext readable", async () => {
		const userKey = await importTestKey();
		const term = makeVocabularyTerm({ translations: { en: "", fr: "changement climatique" } });
		const services = makeServices([term]);

		await fillTranslationsForAddedLanguages({ addedLanguages: ["de"], services, userKey, workspaceId: "ws-1" });

		expect(services.translate).toHaveBeenCalledWith({ origin: "fr", targets: ["de"], text: "changement climatique" });
	});

	it("does nothing when no language was added", async () => {
		const services = makeServices([]);

		await expect(fillTranslationsForAddedLanguages({ addedLanguages: [], services, userKey: await importTestKey(), workspaceId: "ws-1" })).resolves.toBe(0);
		expect(services.getTerms).not.toHaveBeenCalled();
	});
});
