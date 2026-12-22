import { describe, expect, it } from "vitest";

import { getPageRenderWidth, MAX_UNSCALED_PAGE_WIDTH, PDF_PAGE_WIDTH } from "./const";

describe("getPageRenderWidth (B30)", () => {
    it.each([
        ["A4 portrait", 595.28],
        ["US Letter", 612],
        ["the largest unscaled width", MAX_UNSCALED_PAGE_WIDTH],
    ])("keeps %s at its own size, so the annotations stored in pixels stay in place", (_format, width) => {
        expect(getPageRenderWidth(width)).toBe(width);
    });

    it.each([
        ["A4 landscape", 841.89],
        ["A3 landscape", 1190.55],
        ["a huge scan", 5000],
    ])("scales %s to the editor width", (_format, width) => {
        expect(getPageRenderWidth(width)).toBe(PDF_PAGE_WIDTH);
    });
});
