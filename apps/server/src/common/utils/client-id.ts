import { buildMessage, ValidateBy, ValidationOptions } from "class-validator";

/** Lowercase UUID v4 as produced by `crypto.randomUUID()` in the browser (ids of new rows are generated client-side) */
export const CLIENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Message of the 409 answered when a client id is already taken by another owner or parent */
export const ID_CONFLICT_ERROR = "id_conflict";

const IS_CLIENT_ID = "isClientId";
const PRISMA_UNIQUE_VIOLATION_CODE = "P2002";

export const isClientId = (value: unknown): value is string => {
	return typeof value === "string" && CLIENT_ID_PATTERN.test(value);
};

// The message never echoes the value
export const IsClientId = (validationOptions?: ValidationOptions): PropertyDecorator => {
	return ValidateBy(
		{
			name: IS_CLIENT_ID,
			validator: {
				validate: (value: unknown): boolean => isClientId(value),
				defaultMessage: buildMessage((eachPrefix) => `${eachPrefix}$property must be a UUID v4`, validationOptions),
			},
		},
		validationOptions,
	);
};

/** Prisma unique constraint violation (P2002), detected structurally so any thrown value can be inspected */
export const isUniqueViolation = (error: unknown): boolean => {
	if (typeof error !== "object" || error === null || !("code" in error)) {
		return false;
	}
	return (error as Record<string, unknown>).code === PRISMA_UNIQUE_VIOLATION_CODE;
};
