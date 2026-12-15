import { BadRequestException, InternalServerErrorException } from "@nestjs/common";

import { handleTranslation } from "./handleTranslation";

const BASE_URL = "https://api-free.deepl.test";

type DeepLRequestBody = {
    readonly source_lang: string;
    readonly target_lang: string;
    readonly text: Array<string>;
};

const deepLResponse = (text: string): Response => new Response(JSON.stringify({ translations: [{ text }] }), { status: 200 });

/** Requests are always sent with a JSON string body */
const bodyOf = (init?: RequestInit): unknown => JSON.parse(init?.body as string);
const urlOf = (input: Parameters<typeof fetch>[0]): string => {
    if (typeof input === "string") return (input);

    return (input instanceof URL ? input.href : input.url);
};

describe("handleTranslation", () => {
    const originalEnv = process.env;
    let fetchMock: jest.SpiedFunction<typeof fetch>;

    /** Answers each DeepL call with "<text> [<TARGET>]" so results can be traced back to their target */
    const givenDeepLTranslates = () => fetchMock.mockImplementation(async (_url, init) => {
        const body = bodyOf(init) as DeepLRequestBody;

        return (deepLResponse(`${body.text[0]} [${body.target_lang}]`));
    });

    beforeEach(() => {
        process.env = { ...originalEnv, DEEPL_API_KEY: "secret-key", DEEPL_BASE_URL: BASE_URL };
        delete process.env.GOOGLE_TRANSLATE_API_KEY;
        fetchMock = jest.spyOn(global, "fetch");
    });

    afterEach(() => {
        fetchMock.mockRestore();
        process.env = originalEnv;
    });

    it("translates the text into every target and returns them keyed by locale", async () => {
        givenDeepLTranslates();

        const result = await handleTranslation({ origin: "en", targets: ["fr", "de"], text: "Security Council" });

        expect(result).toEqual({ fr: "Security Council [FR]", de: "Security Council [DE]" });
    });

    it("calls the DeepL v2 endpoint with the API key and DeepL language codes", async () => {
        givenDeepLTranslates();

        await handleTranslation({ origin: "en", targets: ["fr"], text: "Hello" });

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(`${BASE_URL}/v2/translate`);
        expect(init?.method).toBe("POST");
        expect(init?.headers).toEqual(expect.objectContaining({ Authorization: "DeepL-Auth-Key secret-key" }));
        expect(bodyOf(init)).toEqual({ text: ["Hello"], source_lang: "EN", target_lang: "FR" });
    });

    it("uses regional DeepL target codes for English and Portuguese (EN-GB, PT-PT) but bare source codes (A13)", async () => {
        givenDeepLTranslates();

        const result = await handleTranslation({ origin: "pt", targets: ["en"], text: "Olá" });
        await handleTranslation({ origin: "en", targets: ["pt"], text: "Hello" });

        expect(result).toEqual({ en: "Olá [EN-GB]" });
        expect(bodyOf(fetchMock.mock.calls[0][1])).toEqual({ text: ["Olá"], source_lang: "PT", target_lang: "EN-GB" });
        expect(bodyOf(fetchMock.mock.calls[1][1])).toEqual({ text: ["Hello"], source_lang: "EN", target_lang: "PT-PT" });
    });

    it("deduplicates targets and skips the origin language", async () => {
        givenDeepLTranslates();

        const result = await handleTranslation({ origin: "en", targets: ["FR", "fr ", "en"], text: "Hello" });

        expect(Object.keys(result)).toEqual(["fr"]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("throws BadRequestException without calling DeepL for an unsupported origin language", async () => {
        await expect(handleTranslation({ origin: "he", targets: ["fr"], text: "Hello" })).rejects.toThrow(new BadRequestException("Unsupported origin language: he"));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("throws BadRequestException for an unsupported target language", async () => {
        givenDeepLTranslates();

        await expect(handleTranslation({ origin: "en", targets: ["he"], text: "Hello" })).rejects.toThrow(new BadRequestException("Unsupported target language: he"));
    });

    it.each([
        ["no targets", []],
        ["only the origin language as target", ["en"]],
    ])("throws BadRequestException when there is %s", async (_, targets) => {
        await expect(handleTranslation({ origin: "en", targets, text: "Hello" })).rejects.toBeInstanceOf(BadRequestException);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("throws InternalServerErrorException with the status when DeepL answers an error", async () => {
        fetchMock.mockResolvedValue(new Response("Quota exceeded", { status: 456 }));

        await expect(handleTranslation({ origin: "en", targets: ["fr"], text: "Hello" })).rejects.toThrow(/DeepL translation failed \(456\): Quota exceeded/);
    });

    it("throws InternalServerErrorException when DeepL returns an empty translation", async () => {
        fetchMock.mockResolvedValue(deepLResponse("   "));

        await expect(handleTranslation({ origin: "en", targets: ["fr"], text: "Hello" })).rejects.toBeInstanceOf(InternalServerErrorException);
    });

    it.each(["DEEPL_API_KEY", "DEEPL_BASE_URL"])("throws InternalServerErrorException without calling DeepL when %s is missing", async (variable) => {
        delete process.env[variable];

        await expect(handleTranslation({ origin: "en", targets: ["fr"], text: "Hello" })).rejects.toBeInstanceOf(InternalServerErrorException);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    describe("Google Translate fallback", () => {
        const googleResponse = (translatedText: string): Response => new Response(JSON.stringify({ data: { translations: [{ translatedText }] } }), { status: 200 });

        /** DeepL answers "<text> [<TARGET>]", Google answers "<text> {<target>}" so each result shows which provider produced it */
        const givenBothProvidersTranslate = () => fetchMock.mockImplementation(async (url, init) => {
            const body = bodyOf(init) as Partial<DeepLRequestBody> & { readonly q?: Array<string>; readonly target?: string; };
            if (urlOf(url).startsWith(BASE_URL)) return (deepLResponse(`${body.text?.[0]} [${body.target_lang}]`));

            return (googleResponse(`${body.q?.[0]} {${body.target}}`));
        });

        beforeEach(() => {
            process.env.GOOGLE_TRANSLATE_API_KEY = "google-key";
        });

        it("uses DeepL for supported targets and Google for the others in the same request", async () => {
            givenBothProvidersTranslate();

            const result = await handleTranslation({ origin: "en", targets: ["fr", "he"], text: "Hello" });

            expect(result).toEqual({ fr: "Hello [FR]", he: "Hello {he}" });
        });

        it("uses Google when the origin language is unsupported by DeepL", async () => {
            givenBothProvidersTranslate();

            const result = await handleTranslation({ origin: "he", targets: ["fr"], text: "Shalom" });

            expect(result).toEqual({ fr: "Shalom {fr}" });
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it("calls the Cloud Translation v2 endpoint with the key in a header, never in the URL", async () => {
            givenBothProvidersTranslate();

            await handleTranslation({ origin: "en", targets: ["he"], text: "Hello" });

            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe("https://translation.googleapis.com/language/translate/v2");
            expect(urlOf(url)).not.toContain("google-key");
            expect(init?.headers).toEqual(expect.objectContaining({ "X-goog-api-key": "google-key" }));
            expect(bodyOf(init)).toEqual({ q: ["Hello"], source: "en", target: "he", format: "text" });
        });

        it("throws InternalServerErrorException with the status when Google answers an error", async () => {
            fetchMock.mockResolvedValue(new Response("quota exceeded", { status: 429 }));

            await expect(handleTranslation({ origin: "en", targets: ["he"], text: "Hello" })).rejects.toThrow(/Google translation failed \(429\)/);
        });

        it("throws InternalServerErrorException when Google returns an empty translation", async () => {
            fetchMock.mockResolvedValue(googleResponse("  "));

            await expect(handleTranslation({ origin: "en", targets: ["he"], text: "Hello" })).rejects.toBeInstanceOf(InternalServerErrorException);
        });
    });
});
