// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WEB_ROOT = path.resolve(__dirname, "../..");
const PDFJS_ROOT = path.join(WEB_ROOT, "node_modules/pdfjs-dist");
/** pdf.js assets served from `public/` (options of `PdfDocument`) */
const PDFJS_ASSETS = ["cmaps", "iccs", "standard_fonts", "wasm"] as const;

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf-8")) as Record<string, any>;
const listFiles = (dir: string): Array<string> => readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .sort();

describe("pdf.js setup (A16)", () => {
    it("pins pdfjs-dist to the exact version react-pdf uses, so the worker matches its API", () => {
        const reactPdf = readJson(path.join(WEB_ROOT, "node_modules/react-pdf/package.json"));
        const web = readJson(path.join(WEB_ROOT, "package.json"));
        const installed = readJson(path.join(PDFJS_ROOT, "package.json"));

        expect(web.dependencies["pdfjs-dist"]).toBe(reactPdf.dependencies["pdfjs-dist"]);
        expect(installed.version).toBe(reactPdf.dependencies["pdfjs-dist"]);
    });

    it.each(PDFJS_ASSETS)("serves the %s of that pdfjs-dist version from public/", (asset) => {
        const served = path.join(WEB_ROOT, "public", asset);
        const source = path.join(PDFJS_ROOT, asset);
        const files = listFiles(source);

        // After upgrading react-pdf, copy node_modules/pdfjs-dist/<asset> to public/<asset> again
        expect(listFiles(served)).toEqual(files);
        for (const file of files) {
            expect(readFileSync(path.join(served, file)).equals(readFileSync(path.join(source, file))), file).toBe(true);
        }
    });
});
