const deeplLanguageMap: Record<string, string> = {
	ar: "AR",
	bg: "BG",
	cs: "CS",
	da: "DA",
	de: "DE",
	el: "EL",
	en: "EN",
	es: "ES",
	et: "ET",
	fi: "FI",
	fr: "FR",
	hu: "HU",
	id: "ID",
	it: "IT",
	ja: "JA",
	ko: "KO",
	lt: "LT",
	lv: "LV",
	nb: "NB",
	nl: "NL",
	pl: "PL",
	pt: "PT",
	ro: "RO",
	ru: "RU",
	sk: "SK",
	sl: "SL",
	sv: "SV",
	tr: "TR",
	uk: "UK",
	zh: "ZH",
};
/**
 * DeepL deprecated the bare `EN` / `PT` target codes: a regional variant must be chosen.
 * Defaults are British English and European Portuguese (the app targets European conference interpreters);
 * explicit regional locales keep their own variant. Source languages always use the bare codes.
 */
const deeplTargetLanguageMap: Record<string, string> = {
	en: "EN-GB",
	"en-gb": "EN-GB",
	"en-us": "EN-US",
	pt: "PT-PT",
	"pt-br": "PT-BR",
	"pt-pt": "PT-PT",
};

const normalizeLocale = (locale: string) => locale.trim().toLowerCase().replace("_", "-");
/** Base language of a locale ("en-us" → "en") */
const getBaseLocale = (locale: string) => normalizeLocale(locale).split("-")[0];

/** DeepL source language code (bare code, e.g. `EN`), or undefined when DeepL does not support the language */
export const toDeepLanguage = (locale: string) => deeplLanguageMap[normalizeLocale(locale)] ?? (
	normalizeLocale(locale) in deeplTargetLanguageMap ? deeplLanguageMap[getBaseLocale(locale)] : undefined
);
/** DeepL target language code (regional variant for English / Portuguese), or undefined when unsupported */
export const toDeepTargetLanguage = (locale: string) => (
	deeplTargetLanguageMap[normalizeLocale(locale)] ?? deeplLanguageMap[normalizeLocale(locale)]
);
export const toLocale = (language: string) => language.trim().toLowerCase();
