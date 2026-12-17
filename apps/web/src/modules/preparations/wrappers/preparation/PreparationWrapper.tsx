import { PropsWithChildren, useMemo } from "react";

import { FoldersActionsProvider, FoldersManagerProvider } from "@/modules/folders";
import { PdfWrapper } from "@/modules/pdf";
import { groupVocabularyByColor, VocabularyWrapper } from "@/modules/vocabulary";

import { PreparationProvider, usePreparations } from "../../contexts";

type PreparationWrapperProps =
    & {
        readonly editable?: boolean;
		readonly isNew: boolean;
    }
    & PropsWithChildren;
export const PreparationWrapper = ({ children, editable = false, isNew }: PreparationWrapperProps) => {
	const { selectedPreparation, selectedPreparationLiveState, selectedPreparationLoadKey } = usePreparations();

    // Recomputed (which resets the live vocabulary) only when a preparation is (re)loaded, not after a save (B20).
    // Edits made during the first save of a new preparation are carried over (B25)
    const grouped = useMemo(() => (
        groupVocabularyByColor(selectedPreparationLiveState?.vocabulary ?? selectedPreparation?.vocabulary)
    ), [selectedPreparationLoadKey]);
 
    return (
        <FoldersManagerProvider editable={editable}>
            <FoldersActionsProvider>
                    <VocabularyWrapper groupedVocabulary={grouped}>
                        <PreparationProvider isNew={isNew}>
                            <PdfWrapper>
                                {children}
                            </PdfWrapper>
                        </PreparationProvider>
                    </VocabularyWrapper>
            </FoldersActionsProvider>
        </FoldersManagerProvider>
    );
};
