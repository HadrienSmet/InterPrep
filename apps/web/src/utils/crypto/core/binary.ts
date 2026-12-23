export type EncryptedBinary = {
    readonly iv: Uint8Array;        // 12 bytes
    readonly payload: Uint8Array;   // ciphertext
};

/**
 * AES-GCM params; `additionalData` (AAD, see cipherContext.ts) is only set when given, so a call without it stays
 * byte-for-byte the unbound (v1) encryption.
 */
const aesGcmParams = (iv: Uint8Array<ArrayBuffer>, additionalData?: Uint8Array<ArrayBuffer>): AesGcmParams => {
    /** @deprecated transitional (ciphertext-binding), removed by WP-10 */
    if (additionalData === undefined) {
        return ({ name: "AES-GCM", iv });
    }

    return ({ name: "AES-GCM", iv, additionalData });
};

export const encryptBinary = async (
    key: CryptoKey,
    buffer: ArrayBuffer,
    additionalData?: Uint8Array<ArrayBuffer>,
): Promise<EncryptedBinary> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));

    const encrypted = await crypto.subtle.encrypt(
        aesGcmParams(iv, additionalData),
        key,
        buffer
    );

    return ({
        iv,
        payload: new Uint8Array(encrypted),
    });
};

export const decryptBinary = async (
    key: CryptoKey,
    encrypted: EncryptedBinary,
    additionalData?: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> => {
    const iv = new Uint8Array(encrypted.iv);
    const payload = new Uint8Array(encrypted.payload);

    return (crypto.subtle.decrypt(
        aesGcmParams(iv, additionalData),
        key,
        payload
    ));
};
