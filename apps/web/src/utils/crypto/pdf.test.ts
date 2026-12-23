// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
    bytesToHex,
    hexToBytes,
    importTestKey,
    LEONOR_PDF_V2_HEX,
    OTHER_RAW_KEY_HEX,
    TEST_OTHER_ROW_ID,
    TEST_ROW_ID,
    useFixedIv,
} from "@/test/crypto";

import { decryptPdfFile, encryptPdfFile } from "./pdf";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n%fake pdf body\n%%EOF");
const makePdf = (name = "speech.pdf"): File => (new File([PDF_BYTES], name, { type: "application/pdf" }));

describe("encryptPdfFile", () => {
    it("matches the independent vector, layout iv (12 bytes) ‖ ciphertext ‖ tag (AAD PdfFile:<id>:pdf)", async () => {
        useFixedIv();
        const key = await importTestKey();

        const encrypted = await encryptPdfFile(new File(["Leonor"], "a.pdf"), key, TEST_ROW_ID);

        expect(bytesToHex(new Uint8Array(await encrypted.arrayBuffer()))).toBe(LEONOR_PDF_V2_HEX);
        expect(encrypted.name).toBe("a.pdf.enc");
    });

    it("appends .enc to the name and uses an opaque content type", async () => {
        const key = await importTestKey();

        const encrypted = await encryptPdfFile(makePdf(), key, TEST_ROW_ID);

        expect(encrypted.name).toBe("speech.pdf.enc");
        expect(encrypted.type).toBe("application/octet-stream");
        expect(encrypted.size).toBe(12 + PDF_BYTES.length + 16);
    });

    it("refuses a non-UUID file id before encrypting", async () => {
        const key = await importTestKey();

        await expect(encryptPdfFile(makePdf(), key, "file-1")).rejects.toThrow();
    });
});

describe("decryptPdfFile", () => {
    it("decrypts the pinned vector with its file id", async () => {
        const key = await importTestKey();
        const stored = new File([hexToBytes(LEONOR_PDF_V2_HEX)], "a.pdf.enc");

        const decrypted = await decryptPdfFile(stored, key, TEST_ROW_ID);

        expect(await decrypted.text()).toBe("Leonor");
        expect(decrypted.type).toBe("application/pdf");
    });

    it("restores the original bytes, name and PDF content type", async () => {
        const key = await importTestKey();
        const encrypted = await encryptPdfFile(makePdf(), key, TEST_ROW_ID);

        const decrypted = await decryptPdfFile(encrypted, key, TEST_ROW_ID);

        expect(decrypted.name).toBe("speech.pdf");
        expect(decrypted.type).toBe("application/pdf");
        expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(PDF_BYTES);
    });

    it("keeps names that do not end with .enc unchanged", async () => {
        const key = await importTestKey();
        const encrypted = await encryptPdfFile(makePdf(), key, TEST_ROW_ID);
        const downloaded = new File([await encrypted.arrayBuffer()], "speech.pdf");

        const decrypted = await decryptPdfFile(downloaded, key, TEST_ROW_ID);

        expect(decrypted.name).toBe("speech.pdf");
    });

    it("rejects a file encrypted with another key", async () => {
        const encrypted = await encryptPdfFile(makePdf(), await importTestKey(), TEST_ROW_ID);

        await expect(decryptPdfFile(encrypted, await importTestKey(OTHER_RAW_KEY_HEX), TEST_ROW_ID)).rejects.toThrow();
    });

    it("rejects a file whose ciphertext was altered", async () => {
        const key = await importTestKey();
        const packed = new Uint8Array(await (await encryptPdfFile(makePdf(), key, TEST_ROW_ID)).arrayBuffer());
        packed[packed.length - 1] ^= 0xff;

        await expect(decryptPdfFile(new File([packed], "speech.pdf.enc"), key, TEST_ROW_ID)).rejects.toThrow();
    });

    it("refuses the bytes of file A served as file B", async () => {
        const key = await importTestKey();
        const fileA = await encryptPdfFile(makePdf(), key, TEST_ROW_ID);

        await expect(decryptPdfFile(fileA, key, TEST_OTHER_ROW_ID)).rejects.toThrow();
    });

    it("refuses unbound bytes (legacy iv ‖ ciphertext without AAD)", async () => {
        const key = await importTestKey();
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, PDF_BYTES));
        const unbound = new File([iv, ciphertext], "speech.pdf.enc");

        await expect(decryptPdfFile(unbound, key, TEST_ROW_ID)).rejects.toThrow();
    });
});
