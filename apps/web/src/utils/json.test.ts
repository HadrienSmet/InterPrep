import { describe, expect, it } from "vitest";

import { safeJsonParse } from "./json";

describe("safeJsonParse", () => {
    it("parses valid JSON", () => {
        expect(safeJsonParse<{ id: number }>("{\"id\":1}")).toEqual({ id: 1 });
    });

    it("replaces the native SyntaxError with a stable message", () => {
        expect(() => safeJsonParse("{oops")).toThrow("Invalid encrypted JSON payload");
    });
});
