import { FILE_TOOLS, RectAction } from "@repo/types";

import { ColorPanelType } from "@/modules/colorPanel";
import { HIGLIGHT_OPACITY, REGULAR_OPACITY, STROKE_SIZE } from "@/modules/files";
import { getPdfRgbColor, handleActionColor } from "@/utils";

import { getPageRenderWidth } from "../../../const";

import { PdfPageSize, RectPdfElement } from "../types";

export const convertRectAction = (
    action: RectAction,
    colorPanel : ColorPanelType | null,
    pageSize: PdfPageSize,
): Array<RectPdfElement> => {
    const { color: actionColor, pageDimensions, rectsArray, tool } = action.element;

    const isHighlight = (
        tool === FILE_TOOLS.HIGHLIGHT ||
        tool === FILE_TOOLS.VOCABULARY
    );
    const opacity = isHighlight
        ? HIGLIGHT_OPACITY
        : REGULAR_OPACITY;
    const rgbColor = handleActionColor(actionColor, colorPanel);
    const color = getPdfRgbColor(rgbColor);

    return (
        rectsArray.map(rect => {
            const { width: pageWidth, height: pageHeight } = pageSize;

            // Screen pixels per pdf point: the page was rendered at `getPageRenderWidth` (B30)
            const scaleFactor = getPageRenderWidth(pageWidth) / pageWidth;
            const scale = (value: number) => value / scaleFactor;

            const height = isHighlight
                ? scale(rect.height)
                : scale(STROKE_SIZE);
            const width = scale(rect.width);
            const x = scale(rect.left - pageDimensions.left);
            const y = pageHeight - scale(rect.bottom - pageDimensions.top);

            return ({
                color,
                height,
                opacity,
                width,
                x,
                y,
            });
        })
    );
};
