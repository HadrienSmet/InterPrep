import { ReactNode } from "react";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ColorKind } from "@repo/types";

import { TestProviders } from "@/test/render";

import { TRANSLATION } from "@/modules/translate";

import { useVocabulary } from "./VocabularyContext";
import { VocabularyProvider } from "./VocabularyProvider";

vi.mock("@/modules/colorPanel", () => ({ useColorPanel: () => ({ colorPanel: null }) }));
vi.mock("@/modules/workspace", () => ({
    useWorkspaces: () => ({ currentWorkspace: { id: "workspace-1", languages: ["en", "fr"] } }),
}));
vi.mock("@/modules/translate", () => ({ TRANSLATION: { translate: vi.fn() } }));

const ERROR = "The automatic translation failed: you can fill in the translations yourself.";
const WORD = {
    color: { kind: ColorKind.INLINE, value: { r: 1, g: 0, b: 0 } },
    filePath: "/report.pdf",
    language: "en",
    pageIndex: 0,
    text: "climate",
} as const;

const renderVocabulary = () => renderHook(() => useVocabulary(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
        <TestProviders>
            <VocabularyProvider>{children}</VocabularyProvider>
        </TestProviders>
    ),
});

describe("VocabularyProvider translation", () => {
    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.mocked(TRANSLATION.translate).mockReset();
    });

    it.each([
        ["refused by the server", () => vi.mocked(TRANSLATION.translate).mockResolvedValue({ message: "DEEPL_API_KEY is not configured.", success: false })],
        ["server unreachable", () => vi.mocked(TRANSLATION.translate).mockRejectedValue(new TypeError("Failed to fetch"))],
    ])("keeps the term, stops waiting and shows an alert when the translation fails (%s)", async (_label, mockFailure) => {
        mockFailure();
        const { result } = renderVocabulary();

        act(() => result.current.addToVocabulary(WORD));

        expect(await screen.findByRole("alert")).toHaveTextContent(ERROR);
        await waitFor(() => expect(result.current.automatedTranslations).toHaveLength(0));
        expect(result.current.groupedVocabulary[0].terms[0].translations).toEqual({ en: "climate", fr: "" });
    });

    it("fills the translations when they arrive", async () => {
        vi.mocked(TRANSLATION.translate).mockResolvedValue({ data: { fr: "climat" }, success: true });
        const { result } = renderVocabulary();

        act(() => result.current.addToVocabulary(WORD));

        await waitFor(() => expect(result.current.groupedVocabulary[0].terms[0].translations).toEqual({ en: "climate", fr: "climat" }));
        expect(result.current.automatedTranslations).toHaveLength(0);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});
