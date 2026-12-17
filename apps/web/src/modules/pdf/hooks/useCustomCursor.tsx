import { ReactNode, RefObject, useEffect, useState } from "react";

import { FileTool, RgbColor } from "@repo/types";

import { CustomCursor } from "@/modules/files";
import { getRgbColor } from "@/utils";

type UseCustomCursorParams = {
	/** Scrollable container of the PDF: the cursor is positioned in its content coordinates */
	readonly containerRef: RefObject<HTMLDivElement | null>;
	readonly isCursorVisible: boolean;
	readonly rgbColor: RgbColor;
	readonly tool: FileTool | null;
};
/**
 * While a tool is selected, hides the system cursor over the PDF container and returns a `CustomCursor` following the
 * mouse (and replayed on scroll); returns null (system cursor restored) without tool.
 */
export const useCustomCursor = ({ containerRef, isCursorVisible, rgbColor, tool }: UseCustomCursorParams): ReactNode => {
	const [customCursor, setCustomCursor] = useState<ReactNode>(null);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;

		// On garde la dernière position souris en coords viewport
		const lastClientPos = { x: 0, y: 0 };
		let hasMouse = false;

		const updateCursorFromClient = (clientX: number, clientY: number) => {
			const rect = container.getBoundingClientRect();

			// IMPORTANT:
			// - clientX/clientY : coords viewport
			// - custom cursor has position:absolute in scrollable container
			// => Have to add scrollTop/scrollLeft
			const x = clientX - rect.left + container.scrollLeft;
			const y = clientY - rect.top + container.scrollTop;

			setCustomCursor(
				<CustomCursor
					color={getRgbColor(rgbColor)}
					opacity={isCursorVisible ? 1 : 0}
					position={{ x, y }}
					tool={tool!}
				/>
			);
		};

		const onMouseMove = (e: MouseEvent) => {
			hasMouse = true;
			lastClientPos.x = e.clientX;
			lastClientPos.y = e.clientY;
			updateCursorFromClient(e.clientX, e.clientY);
		};

		const onScroll = () => {
			// On scroll without moving mouse => replaying last position
			if (!hasMouse) return;
			updateCursorFromClient(lastClientPos.x, lastClientPos.y);
		};

		if (tool) {
			container.style.cursor = "none";

			container.addEventListener("mousemove", onMouseMove);
			container.addEventListener("scroll", onScroll, { passive: true });
		} else {
			container.style.cursor = "auto";
			setCustomCursor(null);
		}

		return () => {
			container.style.cursor = "auto";
			setCustomCursor(null);
			container.removeEventListener("mousemove", onMouseMove);
			container.removeEventListener("scroll", onScroll);
		};
	}, [isCursorVisible, tool, rgbColor]);

	return (customCursor);
};
