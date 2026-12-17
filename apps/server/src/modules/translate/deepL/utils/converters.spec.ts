import { toDeepLanguage, toDeepTargetLanguage, toLocale } from "./converters";

describe("DeepL converters", () => {
    describe("toDeepLanguage", () => {
        it.each([
            ["fr", "FR"],
            ["en", "EN"],
            ["zh", "ZH"],
        ])("maps the app locale %p to the DeepL code %p", (locale, deepLCode) => {
            expect(toDeepLanguage(locale)).toBe(deepLCode);
        });

        it("ignores case and surrounding whitespace", () => {
            expect(toDeepLanguage("  De ")).toBe("DE");
        });

        it.each(["he", "hi", "xx", ""])("returns undefined for a language DeepL does not support (%p)", (locale) => {
            expect(toDeepLanguage(locale)).toBeUndefined();
        });
    });

    describe("toDeepTargetLanguage (A13)", () => {
        it.each([
            ["en", "EN-GB"],
            ["pt", "PT-PT"],
            ["en-US", "EN-US"],
            ["pt_BR", "PT-BR"],
            ["fr", "FR"],
            [" De ", "DE"],
        ])("maps the app locale %p to the DeepL target code %p", (locale, deepLCode) => {
            expect(toDeepTargetLanguage(locale)).toBe(deepLCode);
        });

        it("returns undefined for an unsupported language", () => {
            expect(toDeepTargetLanguage("he")).toBeUndefined();
        });
    });

    describe("toDeepLanguage with regional locales", () => {
        it.each([
            ["en-us", "EN"],
            ["pt-BR", "PT"],
        ])("maps the source locale %p to the bare DeepL code %p", (locale, deepLCode) => {
            expect(toDeepLanguage(locale)).toBe(deepLCode);
        });
    });

    describe("toLocale", () => {
        it("normalises a language code to a trimmed lower-case locale", () => {
            expect(toLocale(" FR ")).toBe("fr");
        });
    });
});
