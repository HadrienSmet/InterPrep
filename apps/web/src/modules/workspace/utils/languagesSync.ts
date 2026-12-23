import { SavedVocabularyTerm } from "@repo/types";

import { CIPHER_CONTEXTS, decryptField, encryptField } from "@/utils";

import { translate } from "@/modules/translate/services";
import { getAllFromWorkspace, patchTranslations, TermTranslationsToAdd } from "@/modules/vocabulary/services";

type WorkspaceLanguages = {
	readonly languages: Array<string>;
	readonly nativeLanguage: string;
};
const toLanguages = ({ languages, nativeLanguage }: WorkspaceLanguages) => (
	new Set([...languages, nativeLanguage].filter(Boolean))
);

/** Languages (working + native) of `next` that `previous` didn't have */
export const getAddedLanguages = (previous: WorkspaceLanguages, next: Partial<WorkspaceLanguages>): Array<string> => {
	const previousLanguages = toLanguages(previous);
	const nextLanguages = toLanguages({
		languages: next.languages ?? previous.languages,
		nativeLanguage: next.nativeLanguage ?? previous.nativeLanguage,
	});

	return ([...nextLanguages].filter(lang => !previousLanguages.has(lang)));
};

/** Max terms per request: keeps the body far below the API's 100 kB limit */
const TERMS_PER_REQUEST = 50;

export type LanguagesSyncServices = {
	readonly getTerms: typeof getAllFromWorkspace;
	readonly patchTranslations: typeof patchTranslations;
	readonly translate: typeof translate;
};
const DEFAULT_SERVICES: LanguagesSyncServices = {
	getTerms: (workspaceId) => getAllFromWorkspace(workspaceId),
	patchTranslations: (params) => patchTranslations(params),
	translate: (params) => translate(params),
};

/** Language and (stored) text to translate from: the language of the oldest occurrence, else any filled translation */
const getSource = (term: SavedVocabularyTerm) => {
	const occurrenceLanguage = term.occurrences?.[0]?.language ?? term.occurrence?.language;
	if (occurrenceLanguage && term.translations[occurrenceLanguage]) {
		return ({ language: occurrenceLanguage, value: term.translations[occurrenceLanguage] });
	}

	const filled = Object.entries(term.translations).find(([, value]) => value !== "");

	return (filled ? { language: filled[0], value: filled[1] } : null);
};

type FillTranslationsParams = {
	readonly addedLanguages: Array<string>;
	readonly services?: LanguagesSyncServices;
	readonly userKey: CryptoKey;
	readonly workspaceId: string;
};
/**
 * Translates the existing vocabulary of a workspace into the languages just added to it. Translations are encrypted,
 * so this runs in the browser: decrypt the source text, translate it (`POST /translate`, like a new term), encrypt
 * the results and send only the new values. Every value is bound to its term and locale (`CIPHER_CONTEXTS.translation`).
 * Best effort: a term that can't be decrypted (a source that is not a v2 envelope of its own location included) or
 * translated is skipped, and the server never overwrites a translation that has a value meanwhile.
 * Returns the number of terms sent.
 */
export const fillTranslationsForAddedLanguages = async ({
	addedLanguages,
	services = DEFAULT_SERVICES,
	userKey,
	workspaceId,
}: FillTranslationsParams): Promise<number> => {
	if (addedLanguages.length === 0) return (0);

	const response = await services.getTerms(workspaceId);
	if (!response.success) throw new Error(`Workspace vocabulary could not be loaded - ${response.message}`);

	const toSend: Array<TermTranslationsToAdd> = [];
	for (const term of response.data) {
		const source = getSource(term);
		if (!source) continue;

		const targets = addedLanguages.filter(lang => lang !== source.language && !term.translations[lang]);
		if (targets.length === 0) continue;

		try {
			// Throws (term skipped) on anything but a v2 envelope of this term and locale: never logged with its value
			const text = await decryptField(userKey, source.value, CIPHER_CONTEXTS.translation(term.id, source.language));
			const translated = await services.translate({ origin: source.language, targets, text });
			if (!translated.success) continue;

			const translations: Record<string, string> = {};
			for (const lang of targets) {
				const value = translated.data[lang];
				if (value) translations[lang] = await encryptField(userKey, value, CIPHER_CONTEXTS.translation(term.id, lang));
			}
			if (Object.keys(translations).length > 0) {
				toSend.push({ id: term.id, translations });
			}
		} catch (error) {
			console.error(`Term ${term.id} could not be translated into the new workspace languages.\nError: `, error);
		}
	}

	for (let index = 0; index < toSend.length; index += TERMS_PER_REQUEST) {
		const result = await services.patchTranslations({ terms: toSend.slice(index, index + TERMS_PER_REQUEST), workspaceId });
		if (!result.success) throw new Error(`New translations could not be saved - ${result.message}`);
	}

	return (toSend.length);
};
