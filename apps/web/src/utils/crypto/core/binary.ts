export type EncryptedBinary = {
    readonly iv: Uint8Array;        // 12 bytes
    readonly payload: Uint8Array;   // ciphertext
};

/** `additionalData` (AAD) binds the ciphertext to the location of the value (see cipherContext.ts). */
export const encryptBinary = async (
    key: CryptoKey,
    buffer: ArrayBuffer,
    additionalData: Uint8Array<ArrayBuffer>,
): Promise<EncryptedBinary> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));

    const encrypted = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData },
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
    additionalData: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> => {
    const iv = new Uint8Array(encrypted.iv);
    const payload = new Uint8Array(encrypted.payload);

    return (crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData },
        key,
        payload
    ));
};
