import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useTextSelection } from "./useTextSelection";

const mountText = (text: string) => {
	const element = document.createElement("div");
	element.textContent = text;
	document.body.appendChild(element);

	return (element);
};
const select = (element: HTMLElement, start: number, end: number) => {
	const range = document.createRange();
	range.setStart(element.firstChild!, start);
	range.setEnd(element.firstChild!, end);
	const selection = window.getSelection()!;
	selection.removeAllRanges();
	selection.addRange(range);
	act(() => {
		document.dispatchEvent(new Event("selectionchange"));
	});

	return (range);
};

describe("useTextSelection (A6)", () => {
	it("keeps the range of a selection made inside the page", () => {
		const page = mountText("renewable energy targets");
		const { result } = renderHook(() => useTextSelection({ current: page }));

		select(page, 0, 9);

		expect(result.current.currentRange?.toString()).toBe("renewable");
	});

	it("ignores a selection outside the page and keeps the previous range", () => {
		const page = mountText("renewable energy targets");
		const outside = mountText("sidebar text");
		const { result } = renderHook(() => useTextSelection({ current: page }));

		select(page, 10, 16);
		select(outside, 0, 7);

		expect(result.current.currentRange?.toString()).toBe("energy");
	});

	it("ignores blank selections", () => {
		const page = mountText("a   b");
		const { result } = renderHook(() => useTextSelection({ current: page }));

		select(page, 1, 4);

		expect(result.current.currentRange).toBeUndefined();
	});

	it("can clear the range and the browser selection, and stops listening once unmounted", () => {
		const page = mountText("renewable energy");
		const { result, unmount } = renderHook(() => useTextSelection({ current: page }));
		select(page, 0, 9);

		act(() => {
			result.current.setCurrentRange(undefined);
			result.current.removeSelection();
		});

		expect(result.current.currentRange).toBeUndefined();
		expect(window.getSelection()?.rangeCount).toBe(0);

		const removeListener = vi.spyOn(document, "removeEventListener");
		unmount();
		expect(removeListener).toHaveBeenCalledWith("selectionchange", expect.any(Function));
	});
});
