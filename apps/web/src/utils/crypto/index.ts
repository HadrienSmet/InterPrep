/**
 * Client-side end-to-end encryption (AES-GCM 256 with the account's data key). Key hierarchy in keys.ts
 * (Argon2id + HKDF, `dek:v1:` wrapped data key) and recoveryKey.ts. Every value is bound to its location
 * (cipherContext.ts, `enc:v2:` envelopes). The data key never leaves the browser unwrapped.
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
