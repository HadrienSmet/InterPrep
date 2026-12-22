/**
 * Client-side end-to-end encryption (AES-GCM 256, key derived from the password with PBKDF2 in userKey.ts).
 * The key never leaves the browser. Changing parameters or formats here makes existing user data unreadable.
 * See docs/security-and-encryption.md before modifying anything in this folder.
 */
export * from "./actions";
export * from "./core";
export * from "./field";
export * from "./keys";
export * from "./pdf";
export * from "./recoveryKey";
export * from "./unreadableFields";
export * from "./userKey";
export * from "./vocabularyFields";
export * from "./vocabularyTerms";
