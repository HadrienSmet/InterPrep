import { DRAWING_TYPES, ElementAction } from "@repo/types";

import { ColorPanelType } from "@/modules/colorPanel";

import { convertPathAction, convertRectAction, convertTextAction } from "./converters";
import { PdfElement, PdfPageSize } from "./types";

type GetPdfElementsParams = {
    readonly colorPanel: ColorPanelType | null;
    /** Size (in pdf points) of the page the element is drawn on */
    readonly pageSize: PdfPageSize;
    readonly typedElement: ElementAction;
};
export const getPdfElements = ({ colorPanel, pageSize, typedElement }: GetPdfElementsParams) => {
    let pdfElements: Array<PdfElement> = [];

    switch (typedElement.type) {
        case DRAWING_TYPES.PATH: {
            const pathElement = convertPathAction(typedElement, colorPanel, pageSize);

            pdfElements.push({ type: typedElement.type, element: pathElement })
            break;
        }
        case DRAWING_TYPES.RECT: {
            const rectangles = convertRectAction(typedElement, colorPanel, pageSize);

            pdfElements = rectangles.map(element => ({ type: typedElement.type, element }));
            break;
        }
        case DRAWING_TYPES.TEXT: {
            const text = convertTextAction(typedElement, colorPanel, pageSize);

            pdfElements.push({ type: typedElement.type, element: text });
            break;
        }
    }

    return (pdfElements);
};
