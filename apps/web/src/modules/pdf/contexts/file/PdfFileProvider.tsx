import { PropsWithChildren, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useSearchParams } from "react-router";

import { useColorPanel } from "@/modules/colorPanel";
import { FIRST_PAGE } from "@/modules/files";
import { useFoldersActions, useFoldersManager } from "@/modules/folders";
import { sleep, URL_PARAMETERS } from "@/utils";
import { PDFDocument } from "@/workers/pdfConfig";

import { applyChangesOnFile, downloadPdf, getPageRenderWidth } from "../../utils";

import { PdfFileContext } from "./PdfFileContext";

export const PdfFileProvider = ({ children }: PropsWithChildren) => {
    const [displayLoader, setDisplayLoader] = useState(false);
    const [isPdfRendered, setIsPdfRendered] = useState(false);
    /** The document could not be loaded or the current page could not be rendered */
    const [loadError, setLoadError] = useState(false);
    /** Number of pages of the pdf file */
    const [numPages, setNumPages] = useState<number>(-1);
    const [pageIndex, setPageIndex] = useState(1);
    /** Decrypted content of the selected file, loaded on demand (A15) */
    const [pdfContent, setPdfContent] = useState<File>();
    /** pdf.js document of `pdfContent`: gives the size of a page before it is rendered */
    const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy>();
    /** Width at which the page `pageIndex` is rendered (B30) */
    const [pageWidth, setPageWidth] = useState<{ readonly pageIndex: number; readonly width: number; }>();

    const containerRef = useRef<HTMLDivElement>(null);
    const pageRef = useRef<HTMLDivElement | null>(null);
    const renderedPages = useRef(0);

    const { colorPanel } = useColorPanel();
    const { getFileActions } = useFoldersActions();
    const { loadFileContent, selectedFile } = useFoldersManager();
    const [searchParams, setSearchParams] = useSearchParams();

    const urlPageIndex = searchParams.get(URL_PARAMETERS.pageIndex);

    const nextPage = () => {
        setSearchParams(prev => {
            const next = new URLSearchParams(prev);

            next.set(URL_PARAMETERS.pageIndex, Math.min(pageIndex + 1, numPages ?? 1).toString());

            return (next);
        });
    };
    const previousPage = () => {
        setSearchParams(prev => {
            const next = new URLSearchParams(prev);

            next.set(URL_PARAMETERS.pageIndex, Math.max(pageIndex - 1, 1).toString());

            return (next);
        });
    };

    const onDocumentLoadSuccess = (pdf: PDFDocumentProxy): void => {
        setNumPages(pdf.numPages);
        setPdfProxy(pdf);
    };
    const onDocumentLoadError = (error: Error) => {
        console.error("An error occured while loading document", error);
        setLoadError(true);
    };
    const onPageRenderError = (error: Error) => {
        console.error("An error occured while rendering page", error);
        setLoadError(true);
    };

    /**
     * Downloads the selected pdf with its annotations printed in it. The export is built on its own copy of the file:
     * the displayed file is never replaced, so the annotations stay on the canvas only and are never baked twice (B29).
     */
    const downloadPdfFile = async () => {
        const metadata = selectedFile.fileInStructure;
        if (!metadata) {
            return;
        }

        setDisplayLoader(true);
        // Lets the loader show up before pdf-lib blocks the main thread
        await sleep(450);

        try {
            // pdf-lib parses the whole file on the main thread: only done when the user exports, never on display.
            const content = await loadFileContent(metadata);
            const pdfDoc = await PDFDocument.load(await content.arrayBuffer());
            const pdfFile = { ...metadata, actions: getFileActions(metadata.id) };
            applyChangesOnFile(pdfFile, pdfDoc, pdfDoc.getPageCount(), colorPanel);

            await downloadPdf(pdfDoc, metadata.name);
        } catch (error) {
            console.error("An error occured while exporting the pdf", error);
        } finally {
            setDisplayLoader(false);
        }
    };

    // ------ USE EFFECTS ------
    useEffect(() => {
        if (selectedFile.path === "") {
            return;
        }
        setSearchParams(prev => {
            const next = new URLSearchParams(prev);

            next.set(URL_PARAMETERS.pageIndex, `${FIRST_PAGE}`);
            next.set(URL_PARAMETERS.filepath, selectedFile.path);

            return (next);
        });
    }, [selectedFile.path]);
    // Display the right page depending on url -> Example on vocabulary occurence link
    useEffect(() => {
        if (!urlPageIndex) return;

        const numPageIndex = Number(urlPageIndex);

        if (!Number.isFinite(numPageIndex)) return;
        if (pageIndex === numPageIndex) return;

        setPageIndex(numPageIndex);
    }, [pageIndex, urlPageIndex]);
    useEffect(() => {
        setIsPdfRendered(false);
        setLoadError(false);
    }, [selectedFile.path, pageIndex]);
    // Shows the loader until the pdf is displayed, then removes it
    useEffect(() => {
        if (selectedFile.path === "") return;

        if (!isPdfRendered) {
            setDisplayLoader(true);
            return;
        }

        // Between 200 and 400 ms
        const randomTimeout = Math.ceil((Math.random() * 200)) + 200;
        const timeout = setTimeout(() => {
            setDisplayLoader(false);
        }, randomTimeout);

        return () => clearTimeout(timeout);
    }, [isPdfRendered, selectedFile.path]);
    // Loads the content of the selected file: in memory for a new file, downloaded and decrypted for a saved one
    useEffect(() => {
        const metadata = selectedFile.fileInStructure;
        // Keeps the displayed document only when it is the same content (a new file whose temporary id was replaced
        // after its first save): otherwise the previous file must not stay rendered while this one loads
        setPdfContent(current => (metadata?.file && current === metadata.file ? current : undefined));
        if (!metadata) return;

        // A load started for a previous file (or by the first StrictMode mount) must not overwrite the current one
        let isCancelled = false;
        loadFileContent(metadata)
            .then(content => {
                if (!isCancelled) setPdfContent(content);
            })
            .catch((error: unknown) => {
                if (isCancelled) return;

                console.error("An error occured while loading the pdf content", error);
                setLoadError(true);
            });

        return () => {
            isCancelled = true;
        };
    }, [selectedFile.fileInStructure?.id, selectedFile.fileInStructure?.file]);
    // Resets all the indicators used to know if the pdf is rendered when the displayed content changes
    useEffect(() => {
        renderedPages.current = 0;

        setIsPdfRendered(false);
        setLoadError(false);
        setNumPages(0);
        setPdfProxy(undefined);
        setPageWidth(undefined);
    }, [pdfContent]);
    // Reads the size of the page to display: pages up to US Letter keep their own size, wider ones are scaled (B30)
    useEffect(() => {
        if (!pdfProxy) return;

        let isCancelled = false;
        pdfProxy.getPage(pageIndex)
            .then(page => {
                if (isCancelled) return;

                setPageWidth({ pageIndex, width: getPageRenderWidth(page.getViewport({ scale: 1 }).width) });
            })
            .catch((error: unknown) => {
                if (isCancelled) return;

                onPageRenderError(error instanceof Error ? error : new Error(String(error)));
            });

        return () => {
            isCancelled = true;
        };
    }, [pdfProxy, pageIndex]);

    const value = {
        containerRef,
        displayLoader,
        downloadPdfFile,
        isPdfRendered,
        loadError,
        nextPage,
        numPages,
        onDocumentLoadError,
        onDocumentLoadSuccess,
        onPageRenderError,
        pageIndex,
        pageRef,
        pageRenderWidth: pageWidth?.pageIndex === pageIndex ? pageWidth.width : undefined,
        pdfContent,
        previousPage,
        renderedPages,
        setIsPdfRendered,
    };

    return (
        <PdfFileContext.Provider value={value}>
            {children}
        </PdfFileContext.Provider>
    );
};
