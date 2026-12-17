import { describe, expect, it } from "vitest";

import { makePdfMetadata } from "@/test/fixtures";

import { countFiles } from "./countFiles";

describe("countFiles", () => {
    it("counts files at every depth but not folders", () => {
        const structure = {
            "a.pdf": makePdfMetadata("a.pdf"),
            Sub: {
                "b.pdf": makePdfMetadata("b.pdf"),
                Deeper: { "c.pdf": makePdfMetadata("c.pdf") },
                Empty: {},
            },
        };

        expect(countFiles(structure)).toBe(3);
    });

    it("returns 0 for an empty folder", () => {
        expect(countFiles({})).toBe(0);
    });
});
