import { TextAction } from "@repo/types";

import { ColorPanelType } from "@/modules/colorPanel";
import { ANNOTATION_SCALE } from "@/modules/files";
import { getPdfRgbColor, handleActionColor } from "@/utils";

import { getPageRenderWidth } from "../../../const";

import { PdfPageSize, TextPdfElement } from "../types";

export const convertTextAction = (
    action: TextAction,
    colorPanel: ColorPanelType | null,
    pageSize: PdfPageSize,
): TextPdfElement => {
    const { color: actionColor, pageDimensions, rect, text } = action.element;

    const rgbColor = handleActionColor(actionColor, colorPanel);
    const color = getPdfRgbColor(rgbColor);

    const { width: pageWidth, height: pageHeight } = pageSize;

    // Screen pixels per pdf point: the page was rendered at `getPageRenderWidth` (B30)
    const scaleFactor = getPageRenderWidth(pageWidth) / pageWidth;
    const scale = (value: number) => value / scaleFactor;

    const size = scale(rect.height * ANNOTATION_SCALE);
    const width = scale(rect.width);
    const x = scale(rect.left - pageDimensions.left) + width - scale(1.5);
    const y = (pageHeight - scale(rect.bottom - pageDimensions.top)) + scale(size);

    const options = {
        color,
        size,
        x,
        y,
    };

    return ({
        options,
        text,
    });
};
