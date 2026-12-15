import { describe, expect, it } from "vitest";

import { capitalize } from "./string";

describe("capitalize", () => {
    it("uppercases the first letter only", () => {
        expect(capitalize("english")).toBe("English");
    });

    it("returns an empty string unchanged", () => {
        expect(capitalize("")).toBe("");
    });
});
