import { act, renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createRouterWrapper } from "@/test/render";

import { useLocale } from "./useLocale";

describe("useLocale", () => {
    it("exposes the locale from the URL", () => {
        const { result } = renderHook(() => useLocale(), { wrapper: createRouterWrapper("/fr/dictionary") });

        expect(result.current.locale).toBe("fr");
    });

    it("switches locale by replacing only the first path segment", () => {
        const { result } = renderHook(() => useLocale(), { wrapper: createRouterWrapper("/en/preparations/fr") });

        act(() => result.current.setLocale("fr"));

        expect(screen.getByTestId("location")).toHaveTextContent("/fr/preparations/fr");
        expect(result.current.locale).toBe("fr");
    });
});
