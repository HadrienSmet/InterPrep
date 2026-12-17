import { describe, expect, it } from "vitest";

import { addZero, formatDate } from "./date";

describe("formatDate", () => {
    it("formats as dd/mm/yy by default", () => {
        expect(formatDate(new Date(2026, 0, 5))).toBe("05/01/26");
    });

    it("keeps the full year in long mode", () => {
        expect(formatDate(new Date(2026, 11, 25), true)).toBe("25/12/2026");
    });

    it("pads single digits only", () => {
        expect(addZero(7)).toBe("07");
        expect(addZero(12)).toBe("12");
    });
});
