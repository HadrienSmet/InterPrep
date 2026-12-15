import { expect } from "@playwright/test";

import type { FakeBackend } from "../fixtures/fakeBackend";

/** Routes that legitimately receive the password (to check it server-side); everything else must never see it. */
const PASSWORD_ROUTES = /^\/auth\/(signin|signup|unlock)$/;
/** The text to translate goes to DeepL in clear by necessity (docs/security-and-encryption.md, "Still in clear in transit") */
const CLEAR_BY_DESIGN_ROUTES = /^\/translate$/;

/**
 * End-to-end check of the encryption contract: none of `secrets` (titles, file names, note texts, terms…) appears in
 * any request body received by the API (except the text sent to translation) or in any object stored in S3, no S3
 * object is a plaintext PDF, and the password only reaches the auth routes.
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
