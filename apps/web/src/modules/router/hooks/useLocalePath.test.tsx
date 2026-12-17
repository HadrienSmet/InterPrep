import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createRouterWrapper } from "@/test/render";

import { useLocalePath } from "./useLocalePath";

describe("useLocalePath", () => {
    it("prefixes a path with the current locale", () => {
        const { result } = renderHook(() => useLocalePath(), { wrapper: createRouterWrapper("/fr/dictionary") });

        expect(result.current("/preparations")).toBe("/fr/preparations");
    });

    it("adds the missing leading slash", () => {
        const { result } = renderHook(() => useLocalePath(), { wrapper: createRouterWrapper("/en") });

        expect(result.current("signup")).toBe("/en/signup");
    });

    it("falls back to the default locale outside a locale route", () => {
        const { result } = renderHook(() => useLocalePath(), { wrapper: createRouterWrapper("/signin", "/signin") });

        expect(result.current("signup")).toBe("/en/signup");
    });
});
