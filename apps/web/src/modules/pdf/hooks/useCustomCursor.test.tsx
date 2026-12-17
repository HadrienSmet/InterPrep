import { isValidElement, ReactElement } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FILE_TOOLS, FileTool } from "@repo/types";

import { useCustomCursor } from "./useCustomCursor";

vi.mock("@/modules/files", () => ({ CustomCursor: () => null }));

type CursorProps = { readonly color: string; readonly opacity: number; readonly position: { x: number; y: number; }; readonly tool: FileTool; };

const RED = { r: 1, g: 0, b: 0 };
const mountContainer = () => {
	const container = document.createElement("div");
	document.body.appendChild(container);
	vi.spyOn(container, "getBoundingClientRect").mockReturnValue({ left: 100, top: 50 } as DOMRect);

	return (container);
};

describe("useCustomCursor (A6)", () => {
	it("without tool: system cursor, no custom cursor", () => {
		const container = mountContainer();

		const { result } = renderHook(() => useCustomCursor({ containerRef: { current: container }, isCursorVisible: true, rgbColor: RED, tool: null }));

		expect(result.current).toBeNull();
		expect(container.style.cursor).toBe("auto");
	});

	it("with a tool: hides the system cursor and follows the mouse in the container's scrolled coordinates", () => {
		const container = mountContainer();
		container.scrollTop = 0;
		const { result } = renderHook(() => useCustomCursor({ containerRef: { current: container }, isCursorVisible: true, rgbColor: RED, tool: FILE_TOOLS.HIGHLIGHT }));

		expect(container.style.cursor).toBe("none");
		act(() => {
			container.dispatchEvent(new MouseEvent("mousemove", { clientX: 130, clientY: 80 }));
		});

		expect(isValidElement(result.current)).toBe(true);
		const { props } = result.current as ReactElement<CursorProps>;
		expect(props.position).toEqual({ x: 30, y: 30 });
		expect(props.opacity).toBe(1);
		expect(props.tool).toBe(FILE_TOOLS.HIGHLIGHT);
	});

	it("is transparent when the mouse is out of the editor", () => {
		const container = mountContainer();
		const { result } = renderHook(() => useCustomCursor({ containerRef: { current: container }, isCursorVisible: false, rgbColor: RED, tool: FILE_TOOLS.UNDERLINE }));

		act(() => {
			container.dispatchEvent(new MouseEvent("mousemove", { clientX: 100, clientY: 50 }));
		});

		expect((result.current as ReactElement<CursorProps>).props.opacity).toBe(0);
	});

	it("restores the system cursor when the tool is unselected", () => {
		const container = mountContainer();
		const { rerender, result } = renderHook((tool: FileTool | null) => (
			useCustomCursor({ containerRef: { current: container }, isCursorVisible: true, rgbColor: RED, tool })
		), { initialProps: FILE_TOOLS.HIGHLIGHT as FileTool | null });
		act(() => {
			container.dispatchEvent(new MouseEvent("mousemove", { clientX: 130, clientY: 80 }));
		});

		rerender(null);

		expect(result.current).toBeNull();
		expect(container.style.cursor).toBe("auto");
	});
});
