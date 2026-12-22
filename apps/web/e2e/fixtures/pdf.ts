import { PDFDocument, StandardFonts } from "pdf-lib";

/** Lines written on each page of the generated PDF (one entry per page). Words are picked to be selected in specs. */
export const PDF_PAGES: ReadonlyArray<ReadonlyArray<string>> = [
	["Climate summit briefing", "renewable energy targets", "carbon neutrality pledge"],
	["Second page", "adaptation fund"],
];

/**
 * Builds a small real PDF (selectable text, two pages) with pdf-lib, so specs exercise pdf.js rendering and its
 * text layer. Deterministic: no creation date, same bytes on every run.
 */
export const makePdf = async (
	pages: ReadonlyArray<ReadonlyArray<string>> = PDF_PAGES,
	/** Page size in pdf points, A4 portrait by default */
	pageSize: [number, number] = [595, 842],
): Promise<Uint8Array<ArrayBuffer>> => {
	const document = await PDFDocument.create();
	const font = await document.embedFont(StandardFonts.Helvetica);
	document.setCreationDate(new Date(0));
	document.setModificationDate(new Date(0));

	for (const lines of pages) {
		const page = document.addPage(pageSize);
		lines.forEach((line, index) => {
			page.drawText(line, { font, size: 22, x: 60, y: 760 - (index * 48) });
		});
	}

	return (new Uint8Array(await document.save({ useObjectStreams: false })));
};
