import { createContext, Dispatch, RefObject, SetStateAction, useContext } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

import { getContextError } from "@/contexts/utils";

type PdfFileContextType = {
    readonly containerRef: RefObject<HTMLDivElement | null>;
    readonly displayLoader: boolean;
    readonly downloadPdfFile: () => Promise<void>;
    readonly isPdfRendered: boolean;
    /** The document could not be loaded or the current page could not be rendered */
    readonly loadError: boolean;
    readonly nextPage: () => void;
    readonly numPages: number | undefined;
    readonly onDocumentLoadError: (error: Error) => void;
    readonly onDocumentLoadSuccess: (document: PDFDocumentProxy) => void;
    readonly onPageRenderError: (error: Error) => void;
    readonly pageIndex: number;
    readonly pageRef: RefObject<HTMLDivElement | null>;
    /** Width at which the current page is rendered, `undefined` until its size is known */
    readonly pageRenderWidth: number | undefined;
    /** Decrypted content of the selected file, `undefined` while it loads */
    readonly pdfContent: File | undefined;
    readonly previousPage: () => void;
    readonly renderedPages: RefObject<number>;
    // TODO - Logic should be changed since single page
    readonly setIsPdfRendered: Dispatch<SetStateAction<boolean>>;
};

export const PdfFileContext = createContext<PdfFileContextType | null>(null);

export const usePdfFile = () => {
    const context = useContext(PdfFileContext);

    if (!context) {
        throw new Error(getContextError("usePdfFile", "PdfFileProvider"));
    }

    return (context);
};
