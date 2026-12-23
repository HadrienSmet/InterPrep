import { buildMessage, ValidateBy, ValidationOptions } from "class-validator";

/** Prefix of every value the browser encrypts with the data key (AES-GCM bound to its location by AAD) */
export const ENCRYPTED_VALUE_PREFIX = "enc:v2:";

/** `enc:v2:` + base64url without padding of iv (12 B) ‖ ciphertext ‖ tag (16 B) */
export const ENCRYPTED_VALUE_PATTERN = /^enc:v2:[A-Za-z0-9_-]+$/;

// iv (12 B) + tag (16 B) of an empty plaintext = 28 bytes = 38 base64url chars without padding
const MIN_ENVELOPE_BODY_LENGTH = 38;
const IS_ENCRYPTED_VALUE = "isEncryptedValue";
const IS_ENCRYPTED_VALUES_RECORD = "isEncryptedValuesRecord";

/** Shape check only (the server cannot decrypt): a well-formed `enc:v2:` envelope */
export const isEncryptedEnvelope = (value: unknown): value is string => {
	if (typeof value !== "string" || !ENCRYPTED_VALUE_PATTERN.test(value)) {
		return false;
	}
	const bodyLength = value.length - ENCRYPTED_VALUE_PREFIX.length;
	// A base64url body of length ≡ 1 (mod 4) cannot encode whole bytes
	return bodyLength >= MIN_ENVELOPE_BODY_LENGTH && bodyLength % 4 !== 1;
};

/** What an encrypted column may hold: `""` (never encrypted) or a v2 envelope */
export const isEncryptedValue = (value: unknown): value is string => {
	return value === "" || isEncryptedEnvelope(value);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype: unknown = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
};

// Messages never echo the value: it may be ciphertext or plaintext a user typed
export const IsEncryptedValue = (validationOptions?: ValidationOptions): PropertyDecorator => {
	return ValidateBy(
		{
			name: IS_ENCRYPTED_VALUE,
			validator: {
				validate: (value: unknown): boolean => isEncryptedValue(value),
				defaultMessage: buildMessage((eachPrefix) => `${eachPrefix}$property must be an enc:v2: envelope`, validationOptions),
			},
		},
		validationOptions,
	);
};

/** A plain object (e.g. translations by locale) whose every value is `""` or a v2 envelope; keys are not checked here */
export const IsEncryptedValuesRecord = (validationOptions?: ValidationOptions): PropertyDecorator => {
	return ValidateBy(
		{
			name: IS_ENCRYPTED_VALUES_RECORD,
			validator: {
				validate: (value: unknown): boolean => {
					return isPlainObject(value) && Object.values(value).every((entry) => isEncryptedValue(entry));
				},
				defaultMessage: buildMessage((eachPrefix) => `${eachPrefix}$property must be an enc:v2: envelope`, validationOptions),
			},
		},
		validationOptions,
	);
};
