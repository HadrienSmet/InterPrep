import { act, renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createRouterWrapper } from "@/test/render";

import { useLocaleNavigate } from "./useLocaleNavigate";

describe("useLocaleNavigate", () => {
    it("navigates to the path inside the current locale", () => {
        const { result } = renderHook(() => useLocaleNavigate(), { wrapper: createRouterWrapper("/fr/preparations") });

        act(() => result.current("dictionary"));

        expect(screen.getByTestId("location")).toHaveTextContent("/fr/dictionary");
    });

    it("keeps an absolute path under the locale", () => {
        const { result } = renderHook(() => useLocaleNavigate(), { wrapper: createRouterWrapper("/en/preparations") });

        act(() => result.current("/"));

        expect(screen.getByTestId("location")).toHaveTextContent(/^\/en\/$/);
    });
});
