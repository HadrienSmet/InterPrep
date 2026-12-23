/**
 * Client-side end-to-end encryption (AES-GCM 256 with the account's data key). v2 key hierarchy in keys.ts
 * (Argon2id + HKDF, `dek:v1:` wrapped data key) and recoveryKey.ts; legacy PBKDF2 derivation in userKey.ts.
 * The data key never leaves the browser unwrapped.
 * Changing parameters or formats here makes existing user data unreadable.
 * See docs/security-and-encryption.md before modifying anything in this folder.
 */
export * from "./actions";
export * from "./cipherContext";
export * from "./core";
export * from "./field";
export * from "./keys";
export * from "./pdf";
export * from "./recoveryKey";
export * from "./unreadableFields";
export * from "./userKey";
export * from "./vocabularyFields";
export * from "./vocabularyTerms";
