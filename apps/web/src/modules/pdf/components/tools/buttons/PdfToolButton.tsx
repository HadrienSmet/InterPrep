import React from "react";
import { useTranslation } from "react-i18next";

import { FileTool } from "@repo/types";

import { IconButton } from "@/components";

import { usePdfTools } from "../../../contexts";

export type ToolButtonItem = {
    readonly icon: React.JSX.Element;
    readonly id: FileTool;
};
type ToolButtonProps = ToolButtonItem;
export const ToolButton = (props: ToolButtonProps) => {
    const { onToolSelection, tool } = usePdfTools();
    const { t } = useTranslation();

    return (
        <IconButton
            isSelected={props.id === tool}
            onClick={() => onToolSelection(props.id === tool ? null : props.id)}
            size="l"
            title={t(`files.editor.tools.${props.id}`)}
            variant="floating"
        >
            {props.icon}
        </IconButton>
    );
};
