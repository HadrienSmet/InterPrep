import { useEffect, useState } from "react";

import { LANGUAGES_STATE, LanguagesState } from "@/modules/folders";

type UseVocabularyLanguageConfirmationParams = {
	/** Language of the selected file (undefined: not defined yet) */
	readonly fileLanguage: string | undefined;
	readonly languagesState: LanguagesState;
	/** Retries the vocabulary creation once the language is defined and confirmed */
	readonly onReady: () => void;
	readonly setLanguagesState: (state: LanguagesState) => void;
};
/**
 * Language flow before a vocabulary term is created from a selection:
 *  1. the file has no language → the (mandatory) files languages modal is opened;
 *  2. the user confirms the language of the term (`languageToConfirm` → `setLanguageToUse`), the selection being kept
 *     in `vocabularyBaseRange` so it can be adjusted meanwhile;
 *  3. once both are done (modal closed), `onReady` is called to create the term.
 */
export const useVocabularyLanguageConfirmation = ({
	fileLanguage,
	languagesState,
	onReady,
	setLanguagesState,
}: UseVocabularyLanguageConfirmationParams) => {
	const [languageToConfirm, setLanguageToConfirm] = useState<string | undefined>(undefined);
	const [languageToUse, setLanguageToUse] = useState<string | undefined>(undefined);
	const [pendingVocabularyCreation, setPendingVocabularyCreation] = useState(false);
	const [vocabularyBaseRange, setVocabularyBaseRange] = useState<Range | undefined>(undefined);

	/**
	 * Language to create the term with, or undefined when the flow has to run first (it is started: modal or
	 * confirmation, and the creation is retried by `onReady`).
	 */
	const requestLanguage = (range: Range): string | undefined => {
		// Need to define language for the file
		if (fileLanguage === undefined) {
			setPendingVocabularyCreation(true);
			setLanguagesState(LANGUAGES_STATE.MANDATORY);
			return (undefined);
		}

		// Need to confirm that the vocabulary term comes from supposed language
		if (languageToUse === undefined) {
			setPendingVocabularyCreation(true);
			setVocabularyBaseRange(range.cloneRange());
			setLanguageToConfirm(fileLanguage);
			return (undefined);
		}

		// Got everything we needed
		if (pendingVocabularyCreation) {
			setPendingVocabularyCreation(false);
		}

		return (languageToUse);
	};
	/** The term was created: ready for the next one */
	const complete = () => {
		setVocabularyBaseRange(undefined);
		setLanguageToUse(undefined);
	};
	/** Abandons the flow (and closes the languages modal) */
	const cancel = () => {
		setVocabularyBaseRange(undefined);
		setPendingVocabularyCreation(false);
		setLanguageToConfirm(undefined);
		setLanguageToUse(undefined);
		setLanguagesState(LANGUAGES_STATE.NULL);
	};

	// Responsible to add the new vocabulary term after defining and cofirming language
	useEffect(() => {
		if (
			!pendingVocabularyCreation ||
			languagesState !== LANGUAGES_STATE.NULL ||
			!fileLanguage
		) {
			return;
		}

		onReady();
	}, [
		languagesState,
		languageToConfirm,
		languageToUse,
		pendingVocabularyCreation,
		fileLanguage,
	]);

	return ({
		cancel,
		complete,
		languageToConfirm,
		requestLanguage,
		setLanguageToConfirm,
		setLanguageToUse,
		vocabularyBaseRange,
	});
};
