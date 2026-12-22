import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { 
	PiArrowLeft, 
	PiArrowRight, 
	PiChatText, 
	PiDownloadSimple, 
	PiFloppyDisk, 
	PiPaintBrush, 
	PiPaintBucket, 
	PiPencil, 
	PiPencilLine, 
	PiTranslate, 
} from "react-icons/pi";

import { ColorKind, FILE_TOOLS, RgbColor } from "@repo/types";

import { DraggableSection, IconButton, useDraggableSection } from "@/components";
import { ColorPicker, ColorSwatch, useColorPanel } from "@/modules/colorPanel";
import { useFoldersActions, useFoldersManager } from "@/modules/folders";
import { usePreparation, usePreparations } from "@/modules/preparations";
import { useVocabularyTable } from "@/modules/vocabulary";
import { getRgbColor, handleActionColor } from "@/utils";

import { usePdfFile, usePdfTools } from "../../contexts";

import { HistoryButton, HistoryButtonItem, ToolButton, ToolButtonItem } from "./buttons";
import "./pdfTools.scss";

const PANEL_PADDING = 8 as const;
const PANEL_SIZE = 313 as const;
const COLOR_PICKER_DIMENSION = PANEL_SIZE - (PANEL_PADDING * 2);

const HISTORY_BUTTONS: Array<HistoryButtonItem> = [
    {
        icon: <PiArrowLeft />,
        id: "backward",
    },
    {
        icon: <PiArrowRight />,
        id: "forward",
    },
];
// TODO: Need to have one source of truth for tools icons
const TOOLS_BUTTONS: Array<ToolButtonItem> = [
    {
        icon: <PiPencilLine />,
        id: FILE_TOOLS.UNDERLINE,
    },
    {
        icon: <PiPaintBucket />,
        id: FILE_TOOLS.HIGHLIGHT,
    },
    {
        icon: <PiPaintBrush />,
        id: FILE_TOOLS.BRUSH,
    },
    {
        icon: <PiChatText />,
        id: FILE_TOOLS.NOTE,
    },
    {
        icon: <PiTranslate />,
        id: FILE_TOOLS.VOCABULARY,
    },
];

const PdfToolsChild = () => {
    const [isPickingColor, setIsPickingColor] = useState(false);

    const { colorPanel } = useColorPanel();
    const { dynamicClass, isLandscape, isLeftSide, isOpen, isTopSide } = useDraggableSection();
    const { foldersActions } = useFoldersActions();
    const { foldersStructure } = useFoldersManager();
    const { downloadPdfFile } = usePdfFile();
    const { color, setColor } = usePdfTools();
    const { createPreparation, isNew, isSaving, patchPreparation, preparation, saveError } = usePreparation();
	const { selectedPreparation } = usePreparations();
    const { t } = useTranslation();
    const { list: vocabularyTerms } = useVocabularyTable();

    const rgbColor = useMemo(() => handleActionColor(color, colorPanel), [color, colorPanel]);
    const colorPickerBg = useMemo(() => getRgbColor(rgbColor), [color, colorPanel]);

    const togglePickingColor = () => setIsPickingColor(state => !state);
    const handlePickerColor = (value: RgbColor) => setColor({ kind: ColorKind.INLINE, value });
    const handlePropositionColor = (colorSwatch: ColorSwatch) => setColor({
        kind: ColorKind.PANEL,
        lastValue: colorSwatch.value,
        value: colorSwatch.id,
    });
    const onSave = () => isNew 
		? createPreparation({
			folders: foldersStructure,
			foldersActions,
			title: preparation.title,
			vocabularyTerms,
		})
		: patchPreparation({
			folders: foldersStructure,
			foldersActions,
			old: selectedPreparation,
			title: preparation.title,
			vocabularyTerms,
		});

    // Cleaning the state on closing panel tools
    useEffect(() => {
        if (!isOpen) {
            setIsPickingColor(false);
        }
    }, [isOpen]);

    return (
        <div className={`pdf-tools ${dynamicClass} ${isLeftSide ? "left" : "right"} ${isTopSide ? "top" : "bot"}`}>
            <div className="pdf-tools-buttons">
                {HISTORY_BUTTONS.map(item => (
                    <HistoryButton
                        key={item.id}
                        {...item}
                    />
                ))}
                {TOOLS_BUTTONS.map(item => (
                    <ToolButton
                        key={item.id}
                        {...item}
                    />
                ))}
                <IconButton
                    onClick={downloadPdfFile}
                    size="l"
                    title={t("actions.download")}
                    variant="floating"
                >
                    <PiDownloadSimple />
                </IconButton>
                <IconButton
                    className={saveError ? "pdf-tools-save--error" : undefined}
                    isPending={isSaving}
                    onClick={onSave}
                    size="l"
                    title={saveError ? t("preparations.saveError") : t("actions.save")}
                    variant="floating"
                >
                    <PiFloppyDisk />
                </IconButton>
                <IconButton
                    isSelected={isPickingColor}
                    onClick={togglePickingColor}
                    size="l"
                    title={t("files.editor.tools.color")}
                    variant="floating"
                >
                    <div
                        className="color-picker-trigger"
                        style={{ backgroundColor: colorPickerBg }}
                    />
                </IconButton>
            </div>
            {saveError && (
                <p
                    className="pdf-tools-error"
                    role="alert"
                >
                    {t("preparations.saveError")}
                </p>
            )}
            <div className={`color-picker-container ${isPickingColor ? "expanded" : ""}`}>
                <ColorPicker
                    color={rgbColor}
                    displayPropositions
                    handlePickerColor={handlePickerColor}
                    handlePropositionColor={handlePropositionColor}
                    height={COLOR_PICKER_DIMENSION}
                    isLandscape={!isLandscape}
                    onSelection={() => setIsPickingColor(false)}
                    width={COLOR_PICKER_DIMENSION}
                />
            </div>
        </div>
    );
};

export const PdfTools = () => {
    const { isEditable, setIsEditable } = useFoldersManager();
    const { t } = useTranslation();

    const onClick = () => setIsEditable(true);

    if (!isEditable) {
        return (
            <IconButton
                className="pdf-edit"
                onClick={onClick}
                title={t("actions.edit")}
                variant="floating"
            >
                <PiPencil />
            </IconButton>
        );
    }

    return (
        <DraggableSection
            expansionEnabled
            rotateEnabled
        >
            <PdfToolsChild />
        </DraggableSection>
    );
};
