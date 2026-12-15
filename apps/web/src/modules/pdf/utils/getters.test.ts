import { describe, expect, it } from "vitest";

import { getDefaultPdfFile } from "./getters";

describe("getDefaultPdfFile (B19)", () => {
    it("gives every dropped file a unique temporary id, even with the same name", () => {
        const first = getDefaultPdfFile(new File(["%PDF"], "speech.pdf", { type: "application/pdf" }));
        const second = getDefaultPdfFile(new File(["%PDF"], "speech.pdf", { type: "application/pdf" }));

        expect(first.name).toBe("speech.pdf");
        expect(second.name).toBe("speech.pdf");
        expect(first.id).not.toBe(second.id);
        expect(first.id).not.toBe("speech.pdf");
    });
});
