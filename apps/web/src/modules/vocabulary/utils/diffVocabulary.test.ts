import { describe, expect, it } from "vitest";

import { ColorKind } from "@repo/types";

import { makeVocabularyTerm } from "@/test/fixtures";

import { diffVocabulary } from "./diffVocabulary";

const saved = makeVocabularyTerm({ id: "term-1" });

describe("diffVocabulary", () => {
    it("reports nothing when terms are unchanged", () => {
        expect(diffVocabulary([saved], [makeVocabularyTerm({ id: "term-1" })])).toEqual({ toAddOrUpdate: [], toRemove: [] });
    });

    it("treats terms without id as new", () => {
        const draft = makeVocabularyTerm({ id: "" });

        const { toAddOrUpdate } = diffVocabulary([saved], [saved, draft]);

        expect(toAddOrUpdate).toEqual([draft]);
    });

    it("treats terms whose id is unknown as additions", () => {
        const synced = makeVocabularyTerm({ id: "term-2" });

        expect(diffVocabulary([saved], [saved, synced]).toAddOrUpdate).toEqual([synced]);
    });

    it("ignores whitespace-only and key-order differences in translations", () => {
        const current = makeVocabularyTerm({ id: "term-1", translations: { " fr ": " changement climatique ", de: "" } });

        expect(diffVocabulary([saved], [current]).toAddOrUpdate).toEqual([]);
    });

    it("reports a term whose translations changed, with normalised translations", () => {
        const current = makeVocabularyTerm({ id: "term-1", translations: { fr: "dérèglement climatique ", de: " Klimawandel" } });

        const { toAddOrUpdate } = diffVocabulary([saved], [current]);

        expect(toAddOrUpdate).toEqual([{ ...current, translations: { de: "Klimawandel", fr: "dérèglement climatique" } }]);
    });

    it("reports a term whose colour changed", () => {
        const current = makeVocabularyTerm({ id: "term-1", color: { kind: ColorKind.PANEL, value: "swatch-1", lastValue: "rgb(0, 0, 0)" } });

        expect(diffVocabulary([saved], [current]).toAddOrUpdate).toHaveLength(1);
    });

    it("reports a term whose occurrence changed", () => {
        const current = makeVocabularyTerm({ id: "term-1", occurrence: { ...saved.occurrence, pageIndex: 7 } });

        expect(diffVocabulary([saved], [current]).toAddOrUpdate).toHaveLength(1);
    });

    it("lists saved terms that disappeared as removals", () => {
        expect(diffVocabulary([saved], []).toRemove).toEqual([{ termId: "term-1" }]);
    });
});
