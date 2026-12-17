import { describe, expect, it } from "vitest";

import { ColorKind } from "@repo/types";

import {
    blendWithWhite,
    getRgbColor,
    getRgbFromString,
    getRoundedRgbColor,
    handleActionColor,
    hslToRgb,
    rgbStringToHex,
    rgbToHsl,
    rgbToRgba,
    stringToRgbColor,
    stringToRgba,
} from "./colors";

const PANEL = {
    colors: [{ id: "swatch-1", name: "Terms", value: "rgb(255, 0, 0)" }],
    id: "panel-1",
    name: "Default",
};

describe("getRgbFromString", () => {
    it("extracts 0-255 channels from a css rgb() string, flooring decimals and clamping negatives", () => {
        expect(getRgbFromString("rgb(12.7, -3, 255)")).toEqual({ r: 12, g: 0, b: 255 });
    });

    it("also reads the rgb part of an rgba() string", () => {
        expect(getRgbFromString("rgba(1, 2, 3, 0.5)")).toEqual({ r: 1, g: 2, b: 3 });
    });
});

describe("pdf (0-1) ⇄ css (0-255) conversions", () => {
    it("converts a 0-1 colour to a css rgb() string", () => {
        expect(getRgbColor({ r: 1, g: 0.5, b: 0 })).toBe("rgb(255, 127.5, 0)");
        expect(getRoundedRgbColor({ r: 1, g: 0.5, b: 0 })).toBe("rgb(255, 127, 0)");
    });

    it("converts a css colour to 0-1 channels", () => {
        expect(stringToRgbColor("rgb(255, 0, 51)")).toEqual({ r: 1, g: 0, b: 0.2 });
    });

    it("builds rgba() strings with the requested opacity", () => {
        expect(rgbToRgba({ r: 1, g: 0, b: 0.2 }, 0.4)).toBe("rgba(255, 0, 51, 0.4)");
        expect(stringToRgba("rgb(255, 0, 51)", 0.4)).toBe("rgba(255, 0, 51, 0.4)");
    });
});

describe("handleActionColor", () => {
    it("returns inline colours as is", () => {
        const value = { r: 0.1, g: 0.2, b: 0.3 };

        expect(handleActionColor({ kind: ColorKind.INLINE, value }, null)).toBe(value);
    });

    it("resolves a panel colour from the current colour panel", () => {
        const color = { kind: ColorKind.PANEL, value: "swatch-1", lastValue: "rgb(0, 0, 0)" } as const;

        expect(handleActionColor(color, PANEL)).toEqual({ r: 1, g: 0, b: 0 });
    });

    it("falls back to lastValue when the swatch is missing from the panel or the panel is not loaded", () => {
        const color = { kind: ColorKind.PANEL, value: "deleted", lastValue: "rgb(0, 255, 0)" } as const;

        expect(handleActionColor(color, PANEL)).toEqual({ r: 0, g: 1, b: 0 });
        expect(handleActionColor(color, null)).toEqual({ r: 0, g: 1, b: 0 });
    });
});

describe("hslToRgb / rgbToHsl", () => {
    it.each([
        [{ h: 0, s: 100, l: 50 }, { r: 1, g: 0, b: 0 }],
        [{ h: 120, s: 100, l: 50 }, { r: 0, g: 1, b: 0 }],
        [{ h: 240, s: 100, l: 50 }, { r: 0, g: 0, b: 1 }],
        [{ h: 0, s: 0, l: 100 }, { r: 1, g: 1, b: 1 }],
    ])("converts hsl %o to rgb %o", (hsl, rgb) => {
        const result = hslToRgb(hsl.h, hsl.s, hsl.l);

        expect(result.r).toBeCloseTo(rgb.r);
        expect(result.g).toBeCloseTo(rgb.g);
        expect(result.b).toBeCloseTo(rgb.b);
    });

    it("is the inverse of hslToRgb for saturated colours", () => {
        const hsl = rgbToHsl(hslToRgb(200, 60, 40));

        expect(hsl.h).toBeCloseTo(200);
        expect(hsl.s).toBeCloseTo(60);
        expect(hsl.l).toBeCloseTo(40);
    });

    it("returns no hue nor saturation for greys", () => {
        expect(rgbToHsl({ r: 0.5, g: 0.5, b: 0.5 })).toEqual({ h: 0, s: 0, l: 50 });
    });
});

describe("blendWithWhite", () => {
    it("mixes the colour with white according to alpha", () => {
        expect(blendWithWhite("rgb(0, 0, 0)", 0.5)).toBe("rgb(128, 128, 128)");
        expect(blendWithWhite("rgb(255, 0, 0)", 1)).toBe("rgb(255, 0, 0)");
    });

    it("falls back to white for unparsable input", () => {
        expect(blendWithWhite("red", 0.5)).toBe("rgb(255, 255, 255)");
    });
});

describe("rgbStringToHex", () => {
    it("returns an opaque ARGB hex string (Excel format)", () => {
        expect(rgbStringToHex("rgb(255, 10, 0)")).toBe("FFFF0A00");
    });

    it("falls back to opaque white for unparsable input", () => {
        expect(rgbStringToHex("transparent")).toBe("FFFFFFFF");
    });
});
