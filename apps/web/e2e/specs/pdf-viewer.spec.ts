import type { Download, Page } from "@playwright/test";
import JSZip from "jszip";
import { PDFArray, PDFDocument } from "pdf-lib";

import { decryptPdfBytes } from "../fixtures/crypto";
import type { FakeBackend } from "../fixtures/fakeBackend";
import { makePdf } from "../fixtures/pdf";
import { expect, test } from "../fixtures/test";
import { EN } from "../support/i18n";

const TITLE = "Viewer checks";

const readDownload = async (download: Download): Promise<Buffer> => {
	const chunks: Array<Buffer> = [];
	for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);

	return (Buffer.concat(chunks));
};
/** Encrypted PDF contents downloaded from S3 so far */
const s3Downloads = (backend: FakeBackend) => backend.requests.filter(({ method, target }) => target === "s3" && method === "GET");

/** Content streams of the first page: pdf-lib adds some each time annotations are printed in it. */
const contentStreamsOfFirstPage = async (bytes: Uint8Array) => {
	const document = await PDFDocument.load(bytes);
	const contents = document.getPage(0).node.Contents();

	return (contents instanceof PDFArray ? contents.size() : 1);
};
const downloadOpenPdf = async (page: Page) => {
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.locator(".pdf-tools").getByRole("button", { name: EN.actions.download, exact: true }).click(),
	]);

	return (download);
};

test.describe("PDF viewer", () => {
	test("a damaged PDF shows an error instead of an endless loader", async ({ backend, page, preparation, shell, signIn, user }) => {
		const damaged = new TextEncoder().encode("%PDF-1.7\nthis is not a real pdf body");
		await backend.seedPreparation(user.email, user.workspace.id, {
			files: [{ filePath: "", language: "en", name: "damaged.pdf", pdf: damaged }],
			title: TITLE,
		});
		await signIn();
		await shell.goTo("preparations");
		await preparation.open(TITLE);

		await preparation.fileNode("damaged.pdf").click();

		await expect(page.getByRole("alert").filter({ hasText: EN.files.editor.errors.display })).toBeVisible({ timeout: 20_000 });
		await expect(page.locator(".pdf-loader-container .loader")).toHaveCount(0);
	});

	test("a page larger than A4 is scaled to the editor width", async ({ backend, browserLogs, page, preparation, shell, signIn, user }) => {
		// A3 landscape: twice as wide as the editor at scale 1
		const large = await makePdf([["Large format page", "conference floor plan"]], [1191, 842]);
		await backend.seedPreparation(user.email, user.workspace.id, {
			files: [{ filePath: "", language: "en", name: "plan.pdf", pdf: large }],
			title: TITLE,
		});
		await signIn();
		await shell.goTo("preparations");
		await preparation.open(TITLE);

		await preparation.openFile("plan.pdf");

		const box = await page.locator(".react-pdf__Page__canvas").boundingBox();
		expect(box?.width).toBeCloseTo(595, 0);
		await expect(preparation.pdfText).toContainText("conference floor plan");
		// pdf.js runs in its worker (a "fake worker" would parse on the main thread) and finds its assets (A16)
		expect(browserLogs.filter((log) => /fake worker|warning/i.test(log))).toEqual([]);
	});

	test("a US Letter page keeps its own size, so annotations made before stay in place (B30)", async ({ backend, page, preparation, shell, signIn, user }) => {
		const letter = await makePdf([["Letter format page", "opening statement"]], [612, 792]);
		await backend.seedPreparation(user.email, user.workspace.id, {
			files: [{ filePath: "", language: "en", name: "letter.pdf", pdf: letter }],
			title: TITLE,
		});
		await signIn();
		await shell.goTo("preparations");
		await preparation.open(TITLE);

		await preparation.openFile("letter.pdf");

		const box = await page.locator(".react-pdf__Page__canvas").boundingBox();
		expect(box?.width).toBeCloseTo(612, 0);
	});

	test("with a tool chosen first, a real mouse drag annotates the page (the tool cursor never catches the mouse)", async ({ backend, page, preparation, shell, signIn, user }) => {
		await backend.seedPreparation(user.email, user.workspace.id, {
			files: [{ filePath: "", language: "en", name: "mouse.pdf", pdf: await makePdf() }],
			title: TITLE,
		});
		await signIn();
		await shell.goTo("preparations");
		await preparation.open(TITLE);
		await preparation.openFile("mouse.pdf");

		const span = preparation.pdfText.locator("span", { hasText: "renewable energy" }).first();
		await span.scrollIntoViewIfNeeded();
		const box = await span.boundingBox();
		if (!box) throw new Error("text not rendered");
		const y = box.y + box.height / 2;

		await preparation.tool("underline").click();
		await page.mouse.move(box.x + box.width * 0.2, y);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.8, y, { steps: 5 });
		await page.mouse.up();
		await expect.poll(() => preparation.annotatedPixelsOver("renewable energy")).toBeGreaterThan(0);
		await preparation.tool("underline").click();

		const paintedPixels = () => page.evaluate(() => {
			const canvas = document.querySelector<HTMLCanvasElement>(".pdf-editor__canvas");
			const { data } = canvas!.getContext("2d")!.getImageData(0, 0, canvas!.width, canvas!.height);
			let painted = 0;
			for (let index = 3; index < data.length; index += 4) {
				if (data[index] > 0) painted++;
			}

			return (painted);
		});
		const beforeBrush = await paintedPixels();
		await preparation.tool("brush").click();
		await page.mouse.move(box.x, box.y + 100);
		await page.mouse.down();
		await page.mouse.move(box.x + 150, box.y + 140, { steps: 10 });
		await page.mouse.up();
		await expect.poll(paintedPixels).toBeGreaterThan(beforeBrush);
	});

	test("downloading a PDF prints the annotations in the export only, never in the file kept by the app (B29)", async ({ backend, page, preparation, signIn, shell, user }) => {
		const pdf = await makePdf();
		await signIn();
		await shell.goTo("preparations");
		await preparation.createNew();
		await preparation.title.fill(TITLE);
		await preparation.drop([{ bytes: pdf, path: "export.pdf" }]);
		await preparation.assignLanguage("English", ["export.pdf"]);
		await preparation.openFile("export.pdf");
		await preparation.annotate("highlight", "renewable energy");

		const first = await downloadOpenPdf(page);
		expect(first.suggestedFilename()).toBe("updated_export.pdf");
		const firstStreams = await contentStreamsOfFirstPage(await readDownload(first));
		expect(firstStreams).toBeGreaterThan(await contentStreamsOfFirstPage(pdf));

		// Downloading again does not print the annotations a second time
		const secondStreams = await contentStreamsOfFirstPage(await readDownload(await downloadOpenPdf(page)));
		expect(secondStreams).toBe(firstStreams);

		// The page still shows the annotation from the canvas, and the saved file is the original one
		await expect.poll(() => preparation.annotatedPixelsOver("renewable energy")).toBeGreaterThan(0);
		await preparation.saveNew();
		await expect(preparation.saveError).toBeHidden();
		const key = await backend.keyOf(user.email);
		const [file] = backend.files;
		expect(await decryptPdfBytes(key, backend.s3Objects.get(file.s3Key) as Uint8Array<ArrayBuffer>, file.id)).toEqual(pdf);
	});

	test.describe("a saved preparation (A15)", () => {
		test.beforeEach(async ({ backend, preparation, shell, signIn, user }) => {
			await backend.seedPreparation(user.email, user.workspace.id, {
				files: [
					{ filePath: "", language: "en", name: "first.pdf", pdf: await makePdf() },
					{ filePath: "", language: "en", name: "second.pdf", pdf: await makePdf([["Second document", "closing remarks"]]) },
				],
				title: TITLE,
			});
			await signIn();
			await shell.goTo("preparations");
			await preparation.open(TITLE);
		});

		test("downloads a PDF only when it is opened, once", async ({ backend, preparation }) => {
			await expect(preparation.fileNode("second.pdf")).toBeVisible();
			expect(s3Downloads(backend)).toHaveLength(0);

			await preparation.openFile("first.pdf");
			expect(s3Downloads(backend)).toHaveLength(1);

			await preparation.openFile("second.pdf");
			await expect(preparation.pdfText).toContainText("closing remarks");
			expect(s3Downloads(backend)).toHaveLength(2);

			// Opened again: served from memory
			await preparation.openFile("first.pdf");
			await expect(preparation.pdfText).toContainText("renewable energy");
			expect(s3Downloads(backend)).toHaveLength(2);
		});

		test("exports every PDF in a ZIP, even those never opened, with their annotations", async ({ page, preparation }) => {
			await preparation.openFile("first.pdf");
			await preparation.enableEditing();
			await preparation.annotate("highlight", "renewable energy");

			const [download] = await Promise.all([
				page.waitForEvent("download"),
				page.getByRole("button", { name: EN.folders.download_one, exact: true }).click(),
			]);
			const zip = await JSZip.loadAsync(await readDownload(download));
			const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort();
			// Named like in the tree, never "first.pdf.pdf" (B31)
			expect(names).toEqual(["first.pdf", "second.pdf"]);

			const [first, second] = await Promise.all(names.map((name) => zip.files[name].async("uint8array")));
			expect(await contentStreamsOfFirstPage(first)).toBeGreaterThan(await contentStreamsOfFirstPage(await makePdf()));
			expect((await PDFDocument.load(second)).getPageCount()).toBe(1);
		});
	});
});
