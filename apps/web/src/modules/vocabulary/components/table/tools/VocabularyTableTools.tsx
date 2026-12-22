import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PiDownloadSimple, PiMagnifyingGlass } from "react-icons/pi";

import { Button, DraggableSection, IconButton, SearchInput, useDraggableSection } from "@/components";
import { useColorPanel } from "@/modules/colorPanel";
import { useWorkspaces } from "@/modules/workspace";

import { useVocabularyTable } from "../../../contexts";
import { downloadVocabulary } from "../../../utils";

import "./vocabularyTableTools.scss";

type VocabularyTableFilterColumnProps = {
    readonly id: string;
};
const VocabularyTableFilterColumn = ({ id }: VocabularyTableFilterColumnProps) => {
    const { searchingColumn, setSearchingColumn } = useVocabularyTable();

    const onClick = () => setSearchingColumn(id);

    return (
        <Button
            className="vocabulary-table-filter-column"
            isSelected={searchingColumn === id}
            onClick={onClick}
            size="s"
            variant="secondary"
        >
            {id}
        </Button>
    );
};

type VocabularyTableFilterProps = {
    readonly closeSearch: () => void;
};
const VocabularyTableFilter = ({ closeSearch }: VocabularyTableFilterProps) => {
    const { t } = useTranslation();
    const { setSearchValue } = useVocabularyTable();
    const { currentWorkspace } = useWorkspaces();

    const { languages, nativeLanguage } = currentWorkspace!;

    const onSubmit = (value: string) => {
        setSearchValue(value);
        closeSearch();
    };

    return (
        <div className="vocabulary-table-filter">
            <div className="vocabulary-table-filter-header">
                <p>{t("vocabulary.filterLabel")}</p>
                <div className="vocabulary-table-filter-columns">
                    <VocabularyTableFilterColumn id="sources" />
                    <VocabularyTableFilterColumn id={nativeLanguage} />
                    {languages
                        .filter(lng => lng !== nativeLanguage)
                        .map(lng => (
                            <VocabularyTableFilterColumn
                                id={lng}
                                key={lng}
                            />
                        ))
                    }
                </div>
            </div>
            <SearchInput
                onSubmit={onSubmit}
                placeholder={t("vocabulary.placeholders.search")}
            />
        </div>
    );
};
const VocabularyTableToolsChild = () => {
    const [isSearching, setIsSearching] = useState(false);
    const { dynamicClass, isLeftSide, isOpen, isTopSide } = useDraggableSection();

    const { colorPanel } = useColorPanel();
    const { t } = useTranslation();
    const { list } = useVocabularyTable();
    const { currentWorkspace } = useWorkspaces();

    const { languages, nativeLanguage } = currentWorkspace!;

    const headerToUse = [
        t("vocabulary.sources"),
        nativeLanguage,
        ...languages.filter(lng => lng !== nativeLanguage)
    ];

    const closeSearch = () => setIsSearching(false);
    // TODO Get the name from preparation title
    const download = () => downloadVocabulary(list, headerToUse, colorPanel);
    const toggleSearch = () => setIsSearching(state => !state);

    useEffect(() => {
        if (!isOpen) {
            closeSearch();
        }
    }, [isOpen]);

    return (
        <div className={`vocabulary-table-tools-container ${dynamicClass}`}>
            <div className={`vocabulary-table-tools ${dynamicClass} ${isLeftSide ? "left" : "right"} ${isTopSide ? "top" : "bot"}`}>
                <IconButton
                    isSelected={isSearching}
                    onClick={toggleSearch}
                    size="l"
                    title={t("actions.search")}
                    variant="floating"
                >
                    <PiMagnifyingGlass />
                </IconButton>
                <IconButton
                    onClick={download}
                    size="l"
                    title={t("actions.download")}
                    variant="floating"
                >
                    <PiDownloadSimple />
                </IconButton>
            </div>
            <div className={`vocabulary-table-filter-container ${isSearching ? "expanded" : ""}`}>
                <VocabularyTableFilter closeSearch={closeSearch} />
            </div>
        </div>
    );
};
export const VocabularyTableTools = () => {

    return (
        <DraggableSection
            expansionEnabled
            rotateEnabled
        >
            <VocabularyTableToolsChild />
        </DraggableSection>
    );
};
