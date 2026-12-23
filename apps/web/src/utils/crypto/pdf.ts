import { buildAad, CIPHER_CONTEXTS } from "./cipherContext";
import { decryptBinary, encryptBinary } from "./core";

/**
 * Packs the file as `iv (12) ‖ AES-GCM ciphertext ‖ tag`. With `fileId`, the ciphertext is bound to the file
 * (AAD `leonor/enc/v2:PdfFile:<fileId>:pdf`): the bytes of file A can't be served as file B.
 */
export const encryptPdfFile = async (file: File, key: CryptoKey, fileId?: string): Promise<File> => {
    const buffer = await file.arrayBuffer();
    /** @deprecated transitional (ciphertext-binding), removed by WP-10 */
    const additionalData = fileId === undefined ? undefined : buildAad(CIPHER_CONTEXTS.fileContent(fileId));
    const { iv, payload } = await encryptBinary(key, buffer, additionalData);

    const packed = new Uint8Array(iv.byteLength + payload.byteLength);
    packed.set(iv, 0);
    packed.set(payload, iv.byteLength);

    return new File([packed], `${file.name}.enc`, { type: "application/octet-stream" });
};

export const decryptPdfFile = async (file: File, key: CryptoKey, fileId?: string): Promise<File> => {
    const packed = new Uint8Array(await file.arrayBuffer());

    const iv = packed.slice(0, 12);
    const payload = packed.slice(12);

    /** @deprecated transitional (ciphertext-binding), removed by WP-10 */
    const additionalData = fileId === undefined ? undefined : buildAad(CIPHER_CONTEXTS.fileContent(fileId));
    const decrypted = await decryptBinary(key, { iv, payload }, additionalData);

    return new File([decrypted], file.name.replace(/\.enc$/, ""), { type: "application/pdf" });
};
