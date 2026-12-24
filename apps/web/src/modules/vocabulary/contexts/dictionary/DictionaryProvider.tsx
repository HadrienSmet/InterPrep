import { PropsWithChildren, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { SavedVocabularyTerm } from "@repo/types";

import { useToast } from "@/contexts";

import { useAuth } from "@/modules/auth";
import { useWorkspaces } from "@/modules/workspace";
import { decryptVocabularyTermsFromApiSafely } from "@/utils";

import { getAllFromWorkspace } from "../../services";
import { groupVocabularyByColor } from "../../utils";

import { DictionaryContext, DictionaryContextValue } from "./DictionaryContext";

export const DictionaryProvider = ({ children }: PropsWithChildren) => {
    const [isLoading, setIsLoading] = useState(false);
    const [shouldFetch, setShouldFetch] = useState(false);
    const [terms, setTerms] = useState<Array<SavedVocabularyTerm>>([]);

	const { userKey } = useAuth();
    const { currentWorkspace } = useWorkspaces();
    const { t } = useTranslation();
    const { showToast } = useToast();

    useEffect(() => {
        const fetchTerms = async () => {
            if (!currentWorkspace || !userKey) {
                return;
            }

            setIsLoading(true);
            try {
                const response = await getAllFromWorkspace(currentWorkspace.id);

                if (!response.success) {
                    console.error(`An error occured while retrieving the dictionary. [ERROR]: ${response.message}`);
                    showToast({ message: t("vocabulary.errors.dictionary") });
                    return;
                }

                // One undecryptable value shows a placeholder instead of failing the whole dictionary (A11)
                const decryptedVocabulary = await decryptVocabularyTermsFromApiSafely(userKey, response.data, t("commons.unreadableItem"));
                setTerms(decryptedVocabulary);
            } catch (error) {
                // Network error or server unreachable
                console.error("An error occured while retrieving the dictionary.\nError: ", error);
                showToast({ message: t("vocabulary.errors.dictionary") });
            } finally {
                setIsLoading(false);
            }
        };

        if (shouldFetch) {
            fetchTerms();
        }
    }, [shouldFetch, currentWorkspace?.languages]);

    const groupedTerms = useMemo(() => (groupVocabularyByColor(terms)), [terms]);

    const value: DictionaryContextValue = {
        groupedTerms,
        isLoading,
        setShouldFetch,
        terms,
    };

    return (
        <DictionaryContext.Provider value={value}>
            {children}
        </DictionaryContext.Provider>
    );
};
