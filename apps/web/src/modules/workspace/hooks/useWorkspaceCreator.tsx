import { ChangeEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/contexts";

import { useLocaleNavigate } from "@/modules/router";
import { CreateWorkspaceParams, useWorkspaces } from "@/modules/workspace";

import { EMPTY_WORKSPACE } from "../utils";

export const creationSteps = [
    "WORK",
    "NATIVE",
] as const;
export type CreationStep = typeof creationSteps[number];

export const useWorkSpaceCreator = () => {
    const [creationStep, setCreationStep] = useState<CreationStep>(creationSteps[0]);
    const [isPending, setIsPending] = useState(false);
    const [workspace, setWorkspace] = useState<CreateWorkspaceParams>({ ...EMPTY_WORKSPACE });

    const navigate = useLocaleNavigate();
    const { addNewWorkspace } = useWorkspaces();
    const { showToast } = useToast();
    const { t } = useTranslation();

    const handleNativeLanguage = (nativeLanguage: string) => setWorkspace(state => ({
        ...state,
        nativeLanguage,
    }));
    const handleTitle = (e: ChangeEvent<HTMLInputElement>) => setWorkspace(state => ({
        ...state,
        name: e.target.value,
    }));
    const nextStep = async () => {
        const currentStepIndex = creationSteps.findIndex(step => step === creationStep);
        if (currentStepIndex === (creationSteps.length - 1)) {
            setIsPending(true);
            try {
                // undefined: the server refused it (or the session is locked)
                const res = await addNewWorkspace(workspace);
                if (res) {
                    navigate("/");
                } else {
                    showToast({ message: t("workspaces.create.errors.failed") });
                }
            } catch {
                // Network error or server unreachable
                showToast({ message: t("workspaces.create.errors.failed") });
            } finally {
                setIsPending(false);
            }

            return;
        }

        setCreationStep(creationSteps[currentStepIndex + 1])
    };
    const pushLanguage = (language: string) => setWorkspace(state => (
        state.languages.includes(language)
            ? state
            : { ...state, languages: [...state.languages, language] }
    ));
    const removeLanguage = (languageToRemove: string) => setWorkspace(state => ({
        ...state,
        languages: state.languages.filter(language => language !== languageToRemove),
    }));

    return ({
        creationStep,
        handleNativeLanguage,
        handleTitle,
        isPending,
        nextStep,
        pushLanguage,
        removeLanguage,
        workspace,
    });
};
