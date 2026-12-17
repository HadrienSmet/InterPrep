import { InternalServerErrorException } from "@nestjs/common";

const GOOGLE_TRANSLATE_URL = "https://translation.googleapis.com/language/translate/v2";

/** The fallback is optional: without a key, languages unsupported by DeepL keep answering 400 */
export const isGoogleTranslateEnabled = (): boolean => Boolean(process.env.GOOGLE_TRANSLATE_API_KEY);

type TranslateWithGoogleParams = {
	readonly source: string;
	readonly target: string;
	readonly text: string;
};
/** Cloud Translation API (v2, Basic), used for the languages DeepL doesn't support */
export const translateWithGoogle = async ({ source, target, text }: TranslateWithGoogleParams): Promise<string> => {
	const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
	if (!apiKey) throw new InternalServerErrorException("GOOGLE_TRANSLATE_API_KEY is not configured.");

	// The key goes in a header rather than in the query string so it never ends up in URL logs
	const response = await fetch(GOOGLE_TRANSLATE_URL, {
		method: "POST",
		headers: {
			"X-goog-api-key": apiKey,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ q: [text], source, target, format: "text" }),
	});

	if (!response.ok) {
		const errorBody = await response.text().catch(() => "");
		throw new InternalServerErrorException(`Google translation failed (${response.status}): ${errorBody}`);
	}

	const data = (await response.json()) as { data?: { translations?: Array<{ translatedText?: string }> } };
	const translatedText = data.data?.translations?.[0]?.translatedText?.trim();
	if (!translatedText) throw new InternalServerErrorException("Google returned an empty translation.");

	return translatedText;
};
