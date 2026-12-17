// @vitest-environment node
import { describe, expect, it } from "vitest";

import { bytesToHex, importTestKey, LEONOR_CIPHERTEXT_HEX, OTHER_RAW_KEY_HEX, TEST_IV, useFixedIv } from "@/test/crypto";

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
