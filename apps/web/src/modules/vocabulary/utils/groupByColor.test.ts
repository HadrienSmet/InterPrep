import { describe, expect, it } from "vitest";

import { ActionColor, ColorKind } from "@repo/types";

import { makeVocabularyTerm } from "@/test/fixtures";

import { groupVocabularyByColor } from "./groupByColor";

const RED: ActionColor = { kind: ColorKind.INLINE, value: { r: 1, g: 0, b: 0 } };
const PANEL_BLUE: ActionColor = { kind: ColorKind.PANEL, value: "swatch-blue", lastValue: "rgb(0, 0, 255)" };

describe("groupVocabularyByColor", () => {
    it("returns undefined while terms are not loaded", () => {
        expect(groupVocabularyByColor(undefined)).toBeUndefined();
    });

    it("groups terms by colour, keeping first-seen group order and term order", () => {
        const first = makeVocabularyTerm({ id: "1", color: RED });
        const second = makeVocabularyTerm({ id: "2", color: PANEL_BLUE });
        const third = makeVocabularyTerm({ id: "3", color: RED });

        const groups = groupVocabularyByColor([first, second, third]);

        expect(groups).toEqual([
            { colorToUse: RED, terms: [first, third] },
            { colorToUse: PANEL_BLUE, terms: [second] },
        ]);
    });

    it("merges inline colours that only differ beyond 3 decimals", () => {
        const almostRed: ActionColor = { kind: ColorKind.INLINE, value: { r: 0.99999, g: 0, b: 0.0001 } };

        const groups = groupVocabularyByColor([makeVocabularyTerm({ color: RED }), makeVocabularyTerm({ color: almostRed })]);

        expect(groups).toHaveLength(1);
    });

    it("separates panel colours whose last known value differs", () => {
        const recoloured: ActionColor = { ...PANEL_BLUE, lastValue: "rgb(0, 0, 128)" };

        const groups = groupVocabularyByColor([makeVocabularyTerm({ color: PANEL_BLUE }), makeVocabularyTerm({ color: recoloured })]);

        expect(groups).toHaveLength(2);
    });
});
