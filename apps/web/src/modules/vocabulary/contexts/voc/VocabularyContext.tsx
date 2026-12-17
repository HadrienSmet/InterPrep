import { createContext, useContext } from "react";

import { ActionColor, SavedVocabularyTerm } from "@repo/types";

import { getContextError } from "@/contexts/utils";

import { GroupedVocabulary, WordToAdd } from "../../types";

export type AddTranslationParams = {
    readonly color: ActionColor;
    readonly id: string;
    readonly locale: string;
    readonly translation: string;
};
export type TranslationHelper = {
	readonly color: ActionColor;
	readonly id: string;
};
type VocabularyContextType = {
	readonly automatedTranslations: Array<TranslationHelper>;
    readonly groupedVocabulary: Array<GroupedVocabulary>;

    readonly addToVocabulary: (word: WordToAdd) => void;
    readonly addTranslation: (params: AddTranslationParams) => void;
    /** Maps every term (null removes it), keeping the colour groups: used to rebase the live state after a save */
    readonly mapTerms: (mapper: (term: SavedVocabularyTerm) => SavedVocabularyTerm | null) => void;
    readonly remove: (color: ActionColor, id: string) => void;
    readonly update: (color: ActionColor, id: string, item: SavedVocabularyTerm) => void;
};

export const VocabularyContext = createContext<VocabularyContextType | null>(null);

export const useVocabulary = () => {
    const ctx = useContext(VocabularyContext);

    if (!ctx) {
        throw new Error(getContextError("useVocabulary", "VocabularyProvider"));
    }

    return (ctx);
};
