import { describe, expect, it } from "vitest";

import { handleError, isNotFoundError } from "./errors";

describe("handleError", () => {
    it("extracts the message of a NestJS error body (used as i18n key under auth.errors)", () => {
        const body = JSON.stringify({ error: "Unauthorized", message: "wrong_credentials", statusCode: 401 });

        expect(handleError(body)).toBe("wrong_credentials");
    });

    it.each([
        ["a non-JSON body (e.g. proxy HTML error page)", "<html>502</html>"],
        ["validation errors (message is an array)", JSON.stringify({ error: "Bad Request", message: ["email must be an email"], statusCode: 400 })],
        ["a body without message", JSON.stringify({ statusCode: 500 })],
        ["an empty body", ""],
    ])("falls back to the generic code for %s", (_label, body) => {
        expect(handleError(body)).toBe("unknown");
    });
});

describe("isNotFoundError", () => {
    it("recognises a NestJS 404 body", () => {
        expect(isNotFoundError(JSON.stringify({ error: "Not Found", message: "x", statusCode: 404 }))).toBe(true);
    });

    it.each([
        ["another status", JSON.stringify({ error: "Internal", message: "x", statusCode: 500 })],
        ["a non-JSON body", "<html>404</html>"],
        ["an empty body", ""],
    ])("returns false for %s", (_label, message) => {
        expect(isNotFoundError(message)).toBe(false);
    });
});
