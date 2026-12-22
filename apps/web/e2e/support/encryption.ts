import { expect } from "@playwright/test";

import type { FakeBackend } from "../fixtures/fakeBackend";

/**
 * Routes that receive the password of a legacy (v1) account only (sign in, unlock, and the upgrade to v2);
 * everything else must never see it. A v2 account sends it nowhere (asserted by specs/auth.spec.ts).
 */
const PASSWORD_ROUTES = /^\/auth\/(signin|upgrade|unlock)$/;
/** The text to translate goes to DeepL in clear by necessity (docs/security-and-encryption.md, "Still in clear in transit") */
const CLEAR_BY_DESIGN_ROUTES = /^\/translate$/;

/**
 * End-to-end check of the encryption contract: none of `secrets` (titles, file names, note texts, terms…) appears in
 * any request body received by the API (except the text sent to translation) or in any object stored in S3, no S3
 * object is a plaintext PDF, and the password only reaches the legacy auth routes.
 */
export const expectNothingInClear = (backend: FakeBackend, { password, secrets }: { password: string; secrets: Array<string>; }) => {
	const decoder = new TextDecoder("latin1");

	for (const request of backend.requests) {
		const content = request.bytes ? decoder.decode(request.bytes) : request.body;
		const where = `${request.method} ${request.path}`;

		if (!CLEAR_BY_DESIGN_ROUTES.test(request.path)) {
			for (const secret of secrets) {
				expect(content, `"${secret}" was sent in clear to ${where}`).not.toContain(secret);
			}
		}
		if (!PASSWORD_ROUTES.test(request.path)) {
			expect(content, `the password was sent to ${where}`).not.toContain(password);
		}
	}

	for (const [key, object] of backend.s3Objects) {
		const content = decoder.decode(object);
		expect(content.startsWith("%PDF"), `S3 object ${key} is a plaintext PDF`).toBe(false);
		for (const secret of secrets) {
			expect(content, `"${secret}" is readable in S3 object ${key}`).not.toContain(secret);
		}
	}
};

/**
 * A v2 account sends its password nowhere (plan key-management G1): none of `values` (passwords, recovery keys)
 * appears in any request body received by the API, from the request of index `from` on.
 */
export const expectSentNowhere = (backend: FakeBackend, values: Array<string>, from = 0) => {
	for (const request of backend.requests.slice(from)) {
		for (const value of values) {
			expect(request.body, `"${value}" was sent to ${request.method} ${request.path}`).not.toContain(value);
		}
		expect(request.body, `a password field was sent to ${request.method} ${request.path}`).not.toMatch(/"password"/);
	}
};
