/**
 * Shape of a field encrypted in the browser (apps/web/src/utils/crypto/field.ts):
 * "enc:v1:" + base64url without padding of iv (12 bytes) ‖ AES-GCM ciphertext ‖ 16-byte tag.
 * The server never decrypts it; it only checks the shape so the migration can only replace legacy plaintext
 * values by encrypted ones (never the opposite).
 */
export const ENCRYPTED_FIELD_PATTERN = /^enc:v1:[A-Za-z0-9_-]+$/;

const PREFIX_LENGTH = "enc:v1:".length;
/** base64url length of IV + tag (empty plaintext) */
const MIN_BODY_LENGTH = 38;

export const isEncryptedField = (value: unknown): value is string => (
	typeof value === "string" &&
	ENCRYPTED_FIELD_PATTERN.test(value) &&
	value.length - PREFIX_LENGTH >= MIN_BODY_LENGTH &&
	(value.length - PREFIX_LENGTH) % 4 !== 1
);
