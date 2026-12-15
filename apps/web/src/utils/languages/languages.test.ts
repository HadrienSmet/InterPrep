import { describe, expect, it } from "vitest";

import { getLocaleName } from "./getLocaleName";
import { getNativeName } from "./getNativeNames";
import { normalizeCode } from "./normalizeCode";

describe("getNativeName", () => {
    it("returns the autonym of a language", () => {
        expect(getNativeName("fr")).toBe("français");
        expect(getNativeName("de")).toBe("Deutsch");
    });

    it("canonicalises the tag before resolving it", () => {
        expect(getNativeName("pt-br")).toBe(getNativeName("pt-BR"));
    });

    it("returns undefined for an invalid tag instead of throwing", () => {
        expect(getNativeName("not a tag!")).toBeUndefined();
    });
});

describe("getLocaleName", () => {
    it("names a language in the requested UI locale", () => {
        expect(getLocaleName("de", "en")).toBe("German");
        expect(getLocaleName("de", "fr")).toBe("allemand");
    });

    it("returns undefined for an invalid tag instead of throwing", () => {
        expect(getLocaleName("??", "en")).toBeUndefined();
    });
});

describe("normalizeCode", () => {
    it("keeps the first code of a comma-separated list, trimmed", () => {
        expect(normalizeCode(" yi , ji")).toBe("yi");
    });
});
