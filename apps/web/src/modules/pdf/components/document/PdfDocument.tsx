import { useMemo } from "react";
import { Document, Page } from "react-pdf";
import { useSearchParams } from "react-router";

import { REFERENCE_TYPES } from "@repo/types";

import { useFoldersActions, useFoldersManager } from "@/modules/folders";
import { URL_PARAMETERS, URL_VIEWS } from "@/utils";

import { usePdfFile, usePdfNotes, usePdfTools } from "../../contexts";

import { TextInteractive } from "../textInteractive";

import { PageManager } from "./pageManager";
import "./pdfDocument.scss";

/** pdf.js assets copied in `public/` from the pdfjs-dist used by react-pdf (checked by `pdfConfig.test.ts`) */
const OPTIONS = {
    cMapPacked: true,
    cMapUrl: "/cmaps/",
    iccUrl: "/iccs/",
    // pdf.js would otherwise probe `new Function` (font rendering), which the production CSP forbids
    isEvalSupported: false,
    standardFontDataUrl: "/standard_fonts/",
    wasmUrl: "/wasm/",
} as const;

export const PdfDocument = () => {
    const { foldersActions, getPageActions } = useFoldersActions();
    const { selectedFile } = useFoldersManager();
    const {
        numPages,
        onDocumentLoadError,
        onDocumentLoadSuccess,
        onPageRenderError,
        pageIndex,
        pageRef,
        pageRenderWidth,
        pdfContent,
        setIsPdfRendered,
    } = usePdfFile();
    const { setSelectedNote } = usePdfNotes();
    const { onContextMenu, tool } = usePdfTools();
    const [_, setSearchParams] = useSearchParams();

    const pdfFile = selectedFile.fileInStructure!;
    const pageActions = useMemo(() => (
        getPageActions(pdfFile.id, pageIndex)
    ), [foldersActions, pdfFile.id, pageIndex]);

    const displayNoteReferences = (
        pageActions.references &&
        pageActions.references.length > 0
    );
    const displayPageManager: boolean = (
        numPages !== undefined &&
        numPages > 1
    );
    const options = useMemo(() => OPTIONS, []);

    const onRenderSucces = () => setIsPdfRendered(true);
    const onNoteClick = (id: string) => setSelectedNote(id);
    const onVocClick = (id: string) => setSearchParams(prev => {
        const next = new URLSearchParams(prev);

        next.set(URL_PARAMETERS.view, URL_VIEWS.vocabulary);
        next.set(URL_PARAMETERS.term, id);
        next.delete(URL_PARAMETERS.filepath);

        return (next);
    });

    return (
        <div className="pdf-document" ref={pageRef}>

            <Document
                file={pdfContent}
                loading={null}
                noData={null}
                onLoadError={onDocumentLoadError}
                onLoadSuccess={onDocumentLoadSuccess}
                onContextMenu={onContextMenu}
                onSourceError={onDocumentLoadError}
                options={options}
                // Loading and errors are handled by the editor (loader / error message), not by Suspense boundaries
                suspense={false}
			>
				{displayPageManager && (<PageManager />)}
                {pageRenderWidth !== undefined && (
                    <Page
                        className={`pdf-page ${tool !== null ? "tooling" : ""}`}
                        key={`page_${pageIndex}`}
                        onRenderError={onPageRenderError}
                        onRenderSuccess={onRenderSucces}
                        pageNumber={pageIndex}
                        renderAnnotationLayer={false}
                        // Usual formats keep their own size; a large page (A3, plan, scan) is scaled to the container
                        // instead of being rendered at full size (huge canvas and text layer) (B30)
                        width={pageRenderWidth}
                    />
                )}
            </Document>

            {displayNoteReferences && pageActions.references
                .map((ref, i) => {
                    if (ref.type === REFERENCE_TYPES.NOTE) {
                        return (
                            <TextInteractive
                                key={`interactiveRef-${pageIndex}-${i}`}
                                onClick={() => onNoteClick(ref.element.id)}
                                referencingText={ref.element}
                                title="Navigate to note"
                            />
                        );
                    }

                    return (
                        <TextInteractive
                            key={`noteRef-${pageIndex}-${i}`}
                            onClick={() => onVocClick(ref.element.id)}
                            referencingText={ref.element}
                            title="Navigate to vocabulary"
                        />
                    );
                })
            }
        </div>
    );
};
