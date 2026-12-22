import { describe, expect, it } from "vitest";

import { DRAWING_TYPES, FILE_TOOLS, RectAction, SerializableRect } from "@repo/types";

import { convertRectAction } from "./convertRectAction";

const toRect = ({ height, left, top, width }: { height: number; left: number; top: number; width: number; }): SerializableRect => ({
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
    x: left,
    y: top,
});
/** A highlight drawn at (`left`, `top`) px from the page origin, on a page whose box starts at (100, 50) on screen */
const highlight = (rect: { height: number; left: number; top: number; width: number; }): RectAction => ({
    type: DRAWING_TYPES.RECT,
    element: {
        color: { kind: "INLINE", value: { b: 0, g: 1, r: 0 } },
        pageDimensions: toRect({ height: 842, left: 100, top: 50, width: 597 }),
        pageIndex: 1,
        rectsArray: [toRect({ ...rect, left: rect.left + 100, top: rect.top + 50 })],
        tool: FILE_TOOLS.HIGHLIGHT,
    },
} as RectAction);

describe("convertRectAction (export, B30)", () => {
    it("exports a US Letter page 1:1: it is rendered at its own size", () => {
        const [rect] = convertRectAction(highlight({ height: 20, left: 60, top: 100, width: 200 }), null, { height: 792, width: 612 });

        expect(rect.x).toBeCloseTo(60);
        expect(rect.width).toBeCloseTo(200);
        expect(rect.height).toBeCloseTo(20);
        // pdf origin is the bottom left corner
        expect(rect.y).toBeCloseTo(792 - 120);
    });

    it("scales back a wide page, rendered at the editor width", () => {
        const scale = 1190.55 / 595;
        const [rect] = convertRectAction(highlight({ height: 10, left: 30, top: 40, width: 100 }), null, { height: 841.89, width: 1190.55 });

        expect(rect.x).toBeCloseTo(30 * scale);
        expect(rect.width).toBeCloseTo(100 * scale);
        expect(rect.y).toBeCloseTo(841.89 - (50 * scale));
    });
});
