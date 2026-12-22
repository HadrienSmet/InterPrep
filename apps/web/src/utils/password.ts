/**
 * Password policy (plan key-management G7 / D10, NIST SP 800-63B): length only, no composition rules.
 * Enforced in the browser because the server never sees the password of a v2 account.
 * The error codes are i18n keys under `auth.errors.*`.
 */
export type PasswordPolicyError = "password_too_short" | "password_too_long" | "password_is_email";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Lengths are counted in Unicode code points, so an emoji counts as one character. */
export const checkPasswordPolicy = (password: string, email: string): PasswordPolicyError | null => {
	const length = Array.from(password).length;
	if (length < PASSWORD_MIN_LENGTH) {
		return ("password_too_short");
	}
	if (length > PASSWORD_MAX_LENGTH) {
		return ("password_too_long");
	}
	if (password.toLowerCase() === email.trim().toLowerCase()) {
		return ("password_is_email");
	}

	return (null);
};
