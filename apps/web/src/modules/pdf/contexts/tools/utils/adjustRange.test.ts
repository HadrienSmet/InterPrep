import { describe, expect, it } from "vitest";

import { adjustedRange, buildTextIndex, globalOffsetsToRange, rangeToGlobalOffsets } from "./adjustRange";

/** Mimics a pdf.js text layer: one span per text run, sometimes splitting words. */
const createPage = (runs: Array<string>): HTMLElement => {
    const page = document.createElement("div");

    for (const run of runs) {
        const span = document.createElement("span");
        span.textContent = run;
        page.appendChild(span);
    }
    document.body.appendChild(page);

    return (page);
};
const textNodeOf = (page: HTMLElement, spanIndex: number): Text => (page.children[spanIndex].firstChild as Text);
const selectText = (startNode: Text, startOffset: number, endNode: Text, endOffset: number): Range => {
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);

    return (range);
};

describe("buildTextIndex", () => {
    it("concatenates the text runs and records each run's offsets", () => {
        const page = createPage(["Climate ", "chan", "ge policy"]);

        const index = buildTextIndex(page);

        expect(index.text).toBe("Climate change policy");
        expect(index.segments.map(({ start, end }) => [start, end])).toEqual([[0, 8], [8, 12], [12, 21]]);
    });

    it("normalises non-breaking spaces to regular spaces", () => {
        const page = createPage(["net zero"]);

        expect(buildTextIndex(page).text).toBe("net zero");
    });
});

describe("rangeToGlobalOffsets / globalOffsetsToRange", () => {
    it("converts a selection spanning several runs to page-level offsets and back", () => {
        const page = createPage(["Climate ", "chan", "ge policy"]);
        const { segments } = buildTextIndex(page);
        const selection = selectText(textNodeOf(page, 0), 8, textNodeOf(page, 2), 2);

        const offsets = rangeToGlobalOffsets(selection, segments);
        const range = globalOffsetsToRange(segments, offsets!.start, offsets!.end);

        expect(offsets).toEqual({ start: 8, end: 14 });
        expect(range?.toString()).toBe("change");
    });

    it("returns null for a selection outside the indexed page", () => {
        const page = createPage(["inside"]);
        const outside = createPage(["outside"]);

        const offsets = rangeToGlobalOffsets(selectText(textNodeOf(outside, 0), 0, textNodeOf(outside, 0), 3), buildTextIndex(page).segments);

        expect(offsets).toBeNull();
    });
});

describe("adjustedRange", () => {
    it("moves the selection onto the corrected text when it overlaps the original selection", () => {
        const page = createPage(["The ", "climate change", " policy"]);
        // User selected "mate chan"; the term is corrected to "climate change".
        const selection = selectText(textNodeOf(page, 1), 3, textNodeOf(page, 1), 12);

        const range = adjustedRange(page, selection, "climate change");

        expect(range?.toString()).toBe("climate change");
    });

    it("picks the occurrence overlapping the selection rather than an earlier identical one", () => {
        const page = createPage(["tax and ", "carbon tax"]);
        const selection = selectText(textNodeOf(page, 1), 7, textNodeOf(page, 1), 10);

        const range = adjustedRange(page, selection, "tax");

        expect(range?.startContainer).toBe(textNodeOf(page, 1));
        expect(range?.startOffset).toBe(7);
    });

    it("returns null when the corrected text does not overlap the selection", () => {
        const page = createPage(["carbon tax and climate"]);
        const selection = selectText(textNodeOf(page, 0), 0, textNodeOf(page, 0), 6);

        expect(adjustedRange(page, selection, "climate")).toBeNull();
    });

    it("returns null for blank or missing text", () => {
        const page = createPage(["carbon tax"]);
        const selection = selectText(textNodeOf(page, 0), 0, textNodeOf(page, 0), 6);

        expect(adjustedRange(page, selection, "   ")).toBeNull();
        expect(adjustedRange(page, selection, "absent")).toBeNull();
    });
});
