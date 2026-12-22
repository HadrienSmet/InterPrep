import { describe, expect, it } from "vitest";

import { getZipFileName } from "./folders";

describe("getZipFileName (B31)", () => {
    it("keeps the name of a pdf as is", () => {
        expect(getZipFileName("speech.pdf")).toBe("speech.pdf");
        expect(getZipFileName("SPEECH.PDF")).toBe("SPEECH.PDF");
    });

    it("adds the extension to a file renamed without it", () => {
        expect(getZipFileName("speech")).toBe("speech.pdf");
        expect(getZipFileName("speech.pdf.draft")).toBe("speech.pdf.draft.pdf");
    });
});
