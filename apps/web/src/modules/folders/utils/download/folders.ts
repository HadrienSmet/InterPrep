import { saveAs } from "file-saver";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";

import { FileAction, FolderStructure, PdfFile, PdfMetadata } from "@repo/types";

import { ColorPanelType } from "@/modules/colorPanel";
import { applyChangesOnFile } from "@/modules/pdf";

import { isPdfMetadata } from "../../contexts";

export const getPdfDocument = async (file: File) => {
    const arrayBuffer = typeof file === "string"
        ? await fetch(file).then(res => res.arrayBuffer())
        : await file.arrayBuffer();

    const pdfDoc = await PDFDocument.load(arrayBuffer);

    return (pdfDoc);
};
type ZipFileSources = {
    /** Annotations of a file, by page */
    readonly getFileActions: (fileId: string) => Record<number, FileAction>;
    /** Decrypted content of a file (downloaded on demand for a saved file) */
    readonly loadFileContent: (file: PdfMetadata) => Promise<File>;
};
const generatePdfBytes = async (file: PdfMetadata, colorPanel: ColorPanelType | null, sources: ZipFileSources): Promise<Uint8Array> => {
    const pdfDoc = await getPdfDocument(await sources.loadFileContent(file));
    const pdfFile: PdfFile = { ...file, actions: sources.getFileActions(file.id) };

    applyChangesOnFile(pdfFile, pdfDoc, pdfDoc.getPageCount(), colorPanel);

    return (pdfDoc.save());
};
/** Name of a file in the ZIP: its name in the tree, which already ends with ".pdf" unless the user renamed it without (B31) */
export const getZipFileName = (name: string) => (/\.pdf$/i.test(name) ? name : `${name}.pdf`);
const addToZip = async (zip: JSZip, folder: FolderStructure, colorPanel: ColorPanelType | null, sources: ZipFileSources, path = "") => {
    for (const [key, value] of Object.entries(folder)) {
        if (isPdfMetadata(value)) {
            const pdfBytes = await generatePdfBytes(value, colorPanel, sources);

            zip.file(`${path}${getZipFileName(key)}`, pdfBytes);
        } else {
            const subfolder = zip.folder(`${path}${key}/`);
            if (subfolder) {
                await addToZip(subfolder, value, colorPanel, sources, "");
            }
        }
    }
};
export const downloadFolderAsZip = async (
    structures: Array<FolderStructure>,
    colorPanel: ColorPanelType | null,
    sources: ZipFileSources,
    zipName = "documents.zip",
) => {
    const zip = new JSZip();

    for (const structure of structures) {
        await addToZip(zip, structure, colorPanel, sources);
    }

    const zipBlob = await zip.generateAsync({ type: "blob" });

    saveAs(zipBlob, zipName);
};
