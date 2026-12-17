import { vi } from "vitest";

/**
 * Fixed vectors computed independently with Node's `crypto.pbkdf2Sync` + `aes-256-gcm`
 * (password, salt and IV below; iterations 250 000, SHA-256, 32-byte key).
 * They pin the encryption contract described in docs/security-and-encryption.md:
 * if one of them stops matching, existing user data can no longer be decrypted.
 */
export const TEST_PASSWORD = "correct horse battery staple";
export const TEST_SALT = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
export const TEST_SALT_BASE64 = "AAECAwQFBgcICQoLDA0ODw==";
export const TEST_IV = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
export const TEST_RAW_KEY_HEX = "e43e5d24b33433413db544858f3e702c4fa589a6090bf01985ed1d0b436b6540";
/** AES-GCM(key, TEST_IV, "Leonor") = ciphertext ‖ 16-byte tag */
export const LEONOR_CIPHERTEXT_HEX = "940fa2cbf725ea2393765bd1425de5375b27817401d7";
/** AES-GCM(key, TEST_IV, JSON.stringify({ 0: { elements: [] } })) */
export const EMPTY_ACTIONS_CIPHERTEXT_HEX = "a348fd87a22cdbed48fe78d73281bdfa75f5ec2f883a66658b2dcc58526b1b73f1a2097318";
/** Field envelope (utils/crypto/field.ts): "enc:v1:" + base64url(TEST_IV ‖ AES-GCM(key, TEST_IV, "Leonor")) */
export const LEONOR_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
/** Field envelope of a non-ASCII path whose standard base64 would contain "/" and "+" (base64url: "_" and "-") */
export const PATH_FIELD_PLAINTEXT = "/Conférence/Jour 1";
export const PATH_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsM9ymiy_6UUPpB9XbXc7-hrT2OgOLqKFKDApNtFjiHTvzxmQY";

export const hexToBytes = (hex: string): Uint8Array<ArrayBuffer> => (
    new Uint8Array((hex.match(/.{2}/g) ?? []).map((byte) => parseInt(byte, 16)))
);
export const bytesToHex = (bytes: ArrayLike<number>): string => (
    Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
);

/** Imports the key PBKDF2 would derive from TEST_PASSWORD/TEST_SALT, without paying the 250k iterations. */
export const importTestKey = async (rawHex: string = TEST_RAW_KEY_HEX): Promise<CryptoKey> => (
    crypto.subtle.importKey("raw", hexToBytes(rawHex), { name: "AES-GCM" }, false, ["encrypt", "decrypt"])
);
export const OTHER_RAW_KEY_HEX = "00".repeat(32);

/** Makes the next `crypto.getRandomValues` calls fill buffers with TEST_IV, so ciphertexts become deterministic. */
export const useFixedIv = () => (
    vi.spyOn(crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
        if (array instanceof Uint8Array) {
            array.set(TEST_IV.subarray(0, array.length));
        }

        return (array);
    })
);
