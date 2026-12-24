import { ReactNode } from "react";
import { act, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeAuthValue, TestProviders } from "@/test/render";

import { create, patch, remove } from "../../service";
import { ColorPanelType } from "../../types";

import { useColorPanel } from "./ColorPanelContext";
import { ColorPanelProvider } from "./ColorPanelProvider";

vi.mock("../../service", () => ({ create: vi.fn(), getOne: vi.fn(), patch: vi.fn(), remove: vi.fn() }));
vi.mock("../../utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../utils")>()),
    // Nothing is sent to a real server: the names don't need to be encrypted or decrypted here
    decryptColorPanelNames: vi.fn(async (_key: CryptoKey, panel: unknown) => panel),
    encryptColorPanelNames: vi.fn(async (_key: CryptoKey, panel: unknown) => panel),
}));

const PANEL: ColorPanelType = { colors: [{ id: "color-1", name: "Sources", value: "#ff0000" }], id: "panel-1", name: "Default" };

const refused = { success: false as const, message: "Internal server error" };
const unreachable = new TypeError("Failed to fetch");

const renderColorPanel = () => renderHook(() => useColorPanel(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
        <TestProviders auth={makeAuthValue({ userKey: {} as CryptoKey })}>
            <ColorPanelProvider>{children}</ColorPanelProvider>
        </TestProviders>
    ),
});

const ACTIONS = {
    create: {
        error: "The color panel could not be created. Check your connection and try again.",
        run: (value: ReturnType<typeof useColorPanel>) => value.createPanel({ colors: [], name: "Default" }),
        service: create,
    },
    delete: {
        error: "The color panel could not be deleted. Check your connection and try again.",
        run: (value: ReturnType<typeof useColorPanel>) => value.deletePanel(PANEL.id),
        service: remove,
    },
    update: {
        error: "The color panel could not be saved. Check your connection and try again.",
        run: (value: ReturnType<typeof useColorPanel>) => value.updatePanel(PANEL),
        service: patch,
    },
} as const;

describe("ColorPanelProvider failures", () => {
    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        // A created panel is remembered: the next test would otherwise fetch it on mount
        localStorage.clear();
        vi.mocked(create).mockReset();
        vi.mocked(patch).mockReset();
        vi.mocked(remove).mockReset();
    });

    describe.each(Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>)("%s", (action) => {
        const { error, run, service } = ACTIONS[action];

        it.each([
            ["refused by the server", () => vi.mocked(service).mockResolvedValue(refused)],
            ["server unreachable", () => vi.mocked(service).mockRejectedValue(unreachable)],
        ])("resolves to false, stops the loader and shows an alert (%s)", async (_label, mockFailure) => {
            mockFailure();
            const { result } = renderColorPanel();

            let isDone: boolean | undefined;
            await act(async () => {
                isDone = await run(result.current);
            });

            expect(isDone).toBe(false);
            expect(result.current.isLoading).toBe(false);
            expect(await screen.findByRole("alert")).toHaveTextContent(error);
        });

        it("resolves to true without alert when it succeeds", async () => {
            vi.mocked(service).mockResolvedValue({ success: true, data: PANEL });
            const { result } = renderColorPanel();

            let isDone: boolean | undefined;
            await act(async () => {
                isDone = await run(result.current);
            });

            expect(isDone).toBe(true);
            expect(result.current.isLoading).toBe(false);
            expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        });
    });
});
