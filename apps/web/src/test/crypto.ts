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

/**
 * Key hierarchy v2 (utils/crypto/keys.ts, plan key-management §4.7). Argon2id vectors computed with the server's native
 * `argon2` package (`argon2.hash(password, { type: argon2id, raw: true, salt: TEST_SALT, hashLength: 32, ... })`),
 * HKDF with Node's `crypto.hkdfSync("sha256", ikm, empty salt, info, 32)`, wraps with Node's `aes-256-gcm`
 * (IV = TEST_IV, AAD "leonor/dek/v1"). The wrapped DEK is the legacy key TEST_RAW_KEY_HEX, as for an upgraded account.
 */
export const TEST_ARGON2_PARAMS = { algo: "argon2id", memoryKiB: 19456, iterations: 2, parallelism: 2 } as const;
/** Argon2id(TEST_PASSWORD, TEST_SALT, TEST_ARGON2_PARAMS) */
export const TEST_ARGON2_MASTER_HEX = "d87f42241302fe7d74bfacd866c92457a49699e8a50d19ac8b46273b2c581a90";
/** Non-ASCII password (NFC): checks that the password is hashed as NFC-normalised UTF-8 (argon2 run on `.normalize("NFC")`) */
export const TEST_UNICODE_PASSWORD = "Mot de passe très sûr 🔑".normalize("NFC");
export const TEST_ARGON2_UNICODE_MASTER_HEX = "576d35c3d9995561436bc693430bde44ff1126ac32f5c9b93b3c5b717114cd7a";
/** Fixed master used for the HKDF vectors (bytes 0x20..0x3f), independent of the Argon2 vectors */
export const TEST_MASTER_HEX = "202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f";
/** base64(HKDF(TEST_MASTER, info "leonor/v2/auth")) */
export const TEST_AUTH_KEY = "oq3LEeGWZId2U3eSmYDIuIW56U6WI0JJKRHnQaFgZsg=";
/** base64(HKDF(TEST_MASTER, info "leonor/v2/kek")): the KEK material, never sent anywhere */
export const TEST_KEK_BASE64 = "4/c0omzY1jhqydUQn/2QONR6Qwqyu8WU/lYCWUb8+30=";
/** "dek:v1:" + base64url(TEST_IV ‖ AES-GCM(KEK of TEST_MASTER, TEST_IV, AAD, TEST_RAW_KEY) ‖ tag) */
export const TEST_WRAPPED_DEK = "dek:v1:AQIDBAUGBwgJCgsMy-ZBveQwEUiACYW5N5ULx6K_7UvqtcuBdU8Zmye3H55NVD9C-nHYRYlkTm-oiSTw";
/** Fixed recovery key bytes (0xf0..0xff) and their Crockford base32 form (BigInt conversion, 2 zero padding bits) */
export const TEST_RECOVERY_BYTES_HEX = "f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff";
export const TEST_RECOVERY_KEY_FORMATTED = "Y3RZ-5WZM-YQVF-FY7S-ZBXZ-SZFY-ZW";
/** Crockford base32 of TEST_SALT (bytes 0x00..0x0f) */
export const TEST_SALT_RECOVERY_KEY_FORMATTED = "000G-40R4-0M30-E209-185G-R38E-1W";
/** base64(HKDF(recovery bytes, info "leonor/v2/recovery-auth")) */
export const TEST_RECOVERY_AUTH = "RmeBNMjf9cW3XGWr6pM8D+c8YdhZSFIiAtPY3egp76Y=";
/** Wrap of TEST_RAW_KEY with HKDF(recovery bytes, info "leonor/v2/recovery-kek"), TEST_IV, AAD "leonor/dek/v1" */
export const TEST_WRAPPED_DEK_RECOVERY = "dek:v1:AQIDBAUGBwgJCgsMcui5_L1cQb8i-X-RjU7ol-qnpa_o0UYaydMvjXEotJCgWh1CzDc6iIH0cmCsOY2d";

/**
 * Bound encryption v2 (utils/crypto/cipherContext.ts, plan ciphertext-binding §4.2 / §4.5). Computed independently with
 * Node's `crypto.createCipheriv("aes-256-gcm", TEST_RAW_KEY, TEST_IV)` + `setAAD(Buffer.from(aad, "utf8"))`, the AAD
 * being `leonor/enc/v2:<Table>:<rowKey…>:<column>[:<locale>]` with the row id below. Envelopes: "enc:v2:" +
 * base64url without padding of (TEST_IV ‖ ciphertext ‖ 16-byte tag).
 */
export const TEST_ROW_ID = "3f0c8d2a-6b1e-4c7d-9a2f-1e5b7c9d0a4b";
export const TEST_OTHER_ROW_ID = "9b1e4f60-2c3d-4e5f-8a6b-7c8d9e0f1a2b";
/** "Leonor", AAD `leonor/enc/v2:Preparation:<TEST_ROW_ID>:title` */
export const LEONOR_FIELD_ENVELOPE_V2 = "enc:v2:AQIDBAUGBwgJCgsMlA-iy_clXlVJi7nBMs7XVzCpD1uYsg";
/** PATH_FIELD_PLAINTEXT, AAD `leonor/enc/v2:PdfFile:<TEST_ROW_ID>:filePath` */
export const PATH_FIELD_ENVELOPE_V2 = "enc:v2:AQIDBAUGBwgJCgsM9ymiy_6UUPpB9XbXc7-hrT2OgBtr6GPrSXGCTcgBRYVm_ms";
/** "changement climatique", AAD `leonor/enc/v2:VocabularyTerm:<TEST_ROW_ID>:translations:fr` */
export const TRANSLATION_FR_PLAINTEXT = "changement climatique";
export const TRANSLATION_FR_ENVELOPE_V2 = "enc:v2:AQIDBAUGBwgJCgsMuwKsy_8ylO1K7zXRMJyjuTvHwCeQm7FZWtISLs95MYagX0uKoA";
/** Encrypted PDF of the bytes "Leonor" = TEST_IV ‖ ciphertext ‖ tag, AAD `leonor/enc/v2:PdfFile:<TEST_ROW_ID>:pdf` */
export const LEONOR_PDF_V2_HEX = "0102030405060708090a0b0c940fa2cbf725d2ffedf4b1b2ee8e89a77ba5cc2b59a9";
/** JSON.stringify({ 0: { elements: [] } }), AAD `leonor/enc/v2:PdfFile:<TEST_ROW_ID>:actions` */
export const EMPTY_ACTIONS_ENVELOPE_V2 = "enc:v2:AQIDBAUGBwgJCgsMo0j9h6Is2-1I_njXMoG9-nX17C-I7vh3Jh0vYNgiA_kOwtMR4Q";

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
