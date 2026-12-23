// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
    bytesToHex,
    hexToBytes,
    importTestKey,
    LEONOR_CIPHERTEXT_HEX,
    LEONOR_PDF_V2_HEX,
    OTHER_RAW_KEY_HEX,
    TEST_IV,
    TEST_OTHER_ROW_ID,
    TEST_ROW_ID,
    useFixedIv,
} from "@/test/crypto";

import { decryptPdfFile, encryptPdfFile } from "./pdf";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n%fake pdf body\n%%EOF");
const makePdf = (name = "speech.pdf"): File => (new File([PDF_BYTES], name, { type: "application/pdf" }));

describe("encryptPdfFile", () => {
    it("packs the file as iv (12 bytes) ‖ AES-GCM ciphertext (pinned layout)", async () => {
        useFixedIv();
        const key = await importTestKey();

        const encrypted = await encryptPdfFile(new File(["Leonor"], "a.pdf"), key);
        const packed = new Uint8Array(await encrypted.arrayBuffer());

        expect(packed.slice(0, 12)).toEqual(TEST_IV);
        expect(bytesToHex(packed.slice(12))).toBe(LEONOR_CIPHERTEXT_HEX);
    });

    it("appends .enc to the name and uses an opaque content type", async () => {
        const key = await importTestKey();

        const encrypted = await encryptPdfFile(makePdf(), key);

        expect(encrypted.name).toBe("speech.pdf.enc");
        expect(encrypted.type).toBe("application/octet-stream");
        expect(encrypted.size).toBe(12 + PDF_BYTES.length + 16);
    });
});

describe("decryptPdfFile", () => {
    it("restores the original bytes, name and PDF content type", async () => {
        const key = await importTestKey();
        const encrypted = await encryptPdfFile(makePdf(), key);

        const decrypted = await decryptPdfFile(encrypted, key);

        expect(decrypted.name).toBe("speech.pdf");
        expect(decrypted.type).toBe("application/pdf");
        expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(PDF_BYTES);
    });

    it("keeps names that do not end with .enc unchanged", async () => {
        const key = await importTestKey();
        const encrypted = await encryptPdfFile(makePdf(), key);
        const downloaded = new File([await encrypted.arrayBuffer()], "speech.pdf");

        const decrypted = await decryptPdfFile(downloaded, key);

        expect(decrypted.name).toBe("speech.pdf");
    });

    it("rejects a file encrypted with another key", async () => {
        const encrypted = await encryptPdfFile(makePdf(), await importTestKey());

        await expect(decryptPdfFile(encrypted, await importTestKey(OTHER_RAW_KEY_HEX))).rejects.toThrow();
    });

    it("rejects a file whose ciphertext was altered", async () => {
        const key = await importTestKey();
        const packed = new Uint8Array(await (await encryptPdfFile(makePdf(), key)).arrayBuffer());
        packed[packed.length - 1] ^= 0xff;

        await expect(decryptPdfFile(new File([packed], "speech.pdf.enc"), key)).rejects.toThrow();
    });
});

describe("encryptPdfFile / decryptPdfFile bound to the file (AAD PdfFile:<id>:pdf)", () => {
    it("matches the independent vector, layout iv ‖ ciphertext ‖ tag unchanged", async () => {
        useFixedIv();
        const key = await importTestKey();

        const encrypted = await encryptPdfFile(new File(["Leonor"], "a.pdf"), key, TEST_ROW_ID);

        expect(bytesToHex(new Uint8Array(await encrypted.arrayBuffer()))).toBe(LEONOR_PDF_V2_HEX);
        expect(encrypted.name).toBe("a.pdf.enc");
    });

    it("decrypts the pinned vector with its file id", async () => {
        const key = await importTestKey();
        const stored = new File([hexToBytes(LEONOR_PDF_V2_HEX)], "a.pdf.enc");

        const decrypted = await decryptPdfFile(stored, key, TEST_ROW_ID);

        expect(await decrypted.text()).toBe("Leonor");
        expect(decrypted.type).toBe("application/pdf");
    });

    it("refuses the bytes of file A served as file B, and unbound bytes", async () => {
        const key = await importTestKey();
        const fileA = await encryptPdfFile(makePdf(), key, TEST_ROW_ID);
        const unbound = await encryptPdfFile(makePdf(), key);

        await expect(decryptPdfFile(fileA, key, TEST_OTHER_ROW_ID)).rejects.toThrow();
        await expect(decryptPdfFile(fileA, key)).rejects.toThrow();
        await expect(decryptPdfFile(unbound, key, TEST_ROW_ID)).rejects.toThrow();
        expect(new Uint8Array(await (await decryptPdfFile(fileA, key, TEST_ROW_ID)).arrayBuffer())).toEqual(PDF_BYTES);
    });

    it("refuses a non-UUID file id before encrypting", async () => {
        const key = await importTestKey();

        await expect(encryptPdfFile(makePdf(), key, "file-1")).rejects.toThrow();
    });
});
