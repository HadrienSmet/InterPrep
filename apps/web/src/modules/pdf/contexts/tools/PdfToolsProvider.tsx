import { PropsWithChildren, useEffect, useMemo, useState } from "react";
import { MdBorderColor, MdComment, MdFormatColorFill, MdOutlineMenuBook } from "react-icons/md";
import { useTranslation } from "react-i18next";

import {
    FILE_TOOLS,
    GENERATED_RESOURCES,
    TOOLS_ON_SELECTION,

    ActionColor,
    ColorKind,
    FileTool,
    HistoryAction,
} from "@repo/types";

import { useContextMenu } from "@/contexts";
import { useColorPanel } from "@/modules/colorPanel";
import { ActionItem, EditorContextMenuItem } from "@/modules/files";
import { useFoldersActions, useFoldersManager } from "@/modules/folders";
import { getRgbColor, handleActionColor } from "@/utils";

import { useCustomCursor, useTextSelection, useVocabularyLanguageConfirmation } from "../../hooks";
import { handleRange } from "../../utils";

import { usePdfFile } from "../file";
import { usePdfHistory } from "../history";

import { PdfToolsContext, PdfToolsContextType } from "./PdfToolsContext";
import {
    adjustedRange,
    buildInteractiveAction,
    buildNote,
    buildSelectionAction,
    buildVocabularyTerm,
    getNextNoteLabel,
    getNoteId,
    getToolKind,
    TOOL_KINDS,
} from "./utils";

const NEW_DEFAULT_COLOR: ActionColor = {
    kind: ColorKind.INLINE,
    value: {
        r: .2,
        g: 1,
        b: 0,
    },
};
/**
 * Annotation tools of the PDF editor. The DOM-bound pieces live in dedicated hooks (A6): text selection
 * (`useTextSelection`), custom cursor (`useCustomCursor`) and the language flow before a vocabulary term is created
 * (`useVocabularyLanguageConfirmation`); the actions themselves are built by the pure helpers of ./utils.
 */
export const PdfToolsProvider = ({ children }: PropsWithChildren) => {
    const [color, setColor] = useState<ActionColor>(NEW_DEFAULT_COLOR);
	const [isCursorVisible, setIsCursorVisible] = useState(false);
    const [tool, setTool] = useState<FileTool | null>(null);

    const { colorPanel } = useColorPanel();
    const { setContextMenu } = useContextMenu();
    const { getPageActions } = useFoldersActions();
    const { languagesState, selectedFile, setLanguagesState } = useFoldersManager();
    const { containerRef, pageIndex, pageRef } = usePdfFile();
    const { pushAction } = usePdfHistory();
    const { t } = useTranslation();

    const { fileInStructure, path: filePath } = selectedFile;
    const pdfFile = fileInStructure!;

    const rgbColor = useMemo(() => handleActionColor(color, colorPanel), [color, colorPanel]);

    /** Text selection range */
    const { currentRange, removeSelection, setCurrentRange } = useTextSelection(pageRef);
    const customCursor = useCustomCursor({ containerRef, isCursorVisible, rgbColor, tool });
    const languageConfirmation = useVocabularyLanguageConfirmation({
        fileLanguage: fileInStructure?.language,
        languagesState,
        onReady: () => handleInteractiveSelection(FILE_TOOLS.VOCABULARY),
        setLanguagesState,
    });

    // ------ HANDLERS ------
	const cancelVocabularyCreation = () => {
		removeSelection();
		setCurrentRange(undefined);
		setTool(null);
		languageConfirmation.cancel();
	};
    /** Updates the pdf file and clean the tools */
    const handleSelection = (tool: FileTool) => {
        if (!pageRef.current) {
            return;
        }

        const range = currentRange;
        if (!range) {
            return;
        };

        const pageDimensions = pageRef.current.getBoundingClientRect();

        pushAction(buildSelectionAction({
            color,
            pageDimensions,
            pageIndex,
            file: pdfFile.file,
            rectsArray: handleRange(range),
            tool,
        }));
        setCurrentRange(undefined);
        removeSelection();
    };
	const handleInteractiveSelection = (tool: FileTool) => {
		if (
			!currentRange ||
			(
				tool !== FILE_TOOLS.VOCABULARY &&
				tool !== FILE_TOOLS.NOTE
			) ||
			!pageRef.current
		) {
			return;
		}

		const pageDimensions = pageRef.current.getBoundingClientRect();
		const rectsArray = handleRange(currentRange);

		const isNote = tool === FILE_TOOLS.NOTE;
		const actionBase = {
			color,
			pageDimensions,
			pageIndex,
			file: pdfFile.file,
			rectsArray,
			tool,
		};
		let historyAction: HistoryAction;

		if (isNote) {
			const pageActions = getPageActions(pdfFile.id, pageIndex);
			if (!pageActions.generatedResources) return;

			const label = getNextNoteLabel(pageActions.generatedResources, rgbColor, colorPanel);
			const note = buildNote({
				color,
				filePath,
				id: getNoteId(getRgbColor(rgbColor), label),
				pageIndex,
				text: currentRange.toString().trim(),
				y: rectsArray[0].y - pageDimensions.top,
			});

			historyAction = buildInteractiveAction({
				...actionBase,
				label,
				resource: { element: note, type: GENERATED_RESOURCES.NOTE },
			});
		} else {
			// Defines / confirms the language first: the creation is retried once it is done
			const language = languageConfirmation.requestLanguage(currentRange);
			if (language === undefined) {
				return;
			}

			const term = buildVocabularyTerm({
				color,
				filePath,
				language,
				pageIndex,
				text: currentRange.toString().trim(),
			});

			historyAction = buildInteractiveAction({
				...actionBase,
				label: "*",
				resource: { element: term, type: GENERATED_RESOURCES.VOCABULARY },
			});
		}

		removeSelection();
		pushAction(historyAction);
		setCurrentRange(undefined);
		setTool(null);
		languageConfirmation.complete();
	};
	/** Applies a tool on the current selection */
	const applyTool = (tool: FileTool) => {
		const toolKind = getToolKind(tool);

		if (toolKind === TOOL_KINDS.SELECTION) {
			handleSelection(tool);
		} else if (toolKind === TOOL_KINDS.INTERACTIVE) {
			handleInteractiveSelection(tool);
		}
	};
	const updateVocabularyRangeFromText = (nextText: string) => {
		const { vocabularyBaseRange } = languageConfirmation;
		if (!pageRef.current || !vocabularyBaseRange) {
			return (false);
		}

		const nextRange = adjustedRange(
			pageRef.current,
			vocabularyBaseRange,
			nextText,
		);

		if (!nextRange) {
			return (false);
		}

		setCurrentRange(nextRange);
		return (true);
	};

    // Handles the stop text selection
    useEffect(() => {
        const handleMouseUp = () => {
            if (!tool) return;

            applyTool(tool);
        };

        document.addEventListener("mouseup", handleMouseUp);

        return () => {
            document.removeEventListener("mouseup", handleMouseUp);
        };
    }, [color, currentRange, filePath, pdfFile, tool]);
    const actionsRecord: Record<TOOLS_ON_SELECTION, ActionItem> = {
        [TOOLS_ON_SELECTION.UNDERLINE]: {
            icon: <MdBorderColor />,
            onClick: () => handleSelection(FILE_TOOLS.UNDERLINE),
        },
        [TOOLS_ON_SELECTION.HIGHLIGHT]: {
            icon: <MdFormatColorFill />,
            onClick: () => handleSelection(FILE_TOOLS.HIGHLIGHT),
        },
        [TOOLS_ON_SELECTION.NOTE]: {
            icon: <MdComment />,
            onClick: () => handleInteractiveSelection(FILE_TOOLS.NOTE),
        },
        [TOOLS_ON_SELECTION.VOCABULARY]: {
            icon: <MdOutlineMenuBook />,
            onClick: () => handleInteractiveSelection(FILE_TOOLS.VOCABULARY),
        },
    };
    const items = Object.entries(actionsRecord).map(([key, value]) => ({
        children: (
            <EditorContextMenuItem
                actionItem={value}
                tool={key as TOOLS_ON_SELECTION}
                t={t}
            />
        ),
        onClick: value.onClick,
    }));
    // Handles the pdf tools on contextMenu + selectedText
    const onContextMenu = (e: MouseEvent) => {
        if (!currentRange) return;

        e.preventDefault();

        setContextMenu({ x: e.clientX, y: e.clientY }, Object.values(items));
    };
    const onToolSelection = (tool: FileTool | null) => {
        setTool(tool);

        if (!tool) {
            return;
        }

        applyTool(tool);
    };

    const value: PdfToolsContextType = {
		cancelVocabularyCreation,
        color,
        currentRange,
        customCursor,
		languageToConfirm: languageConfirmation.languageToConfirm,
        onContextMenu,
        onToolSelection,
        setColor,
		setIsCursorVisible,
		setLanguageToConfirm: languageConfirmation.setLanguageToConfirm,
		setLanguageToUse: languageConfirmation.setLanguageToUse,
        setTool,
        tool,
		updateVocabularyRangeFromText,
    };

    return (
        <PdfToolsContext.Provider value={value}>
            {children}
        </PdfToolsContext.Provider>
    );
};
