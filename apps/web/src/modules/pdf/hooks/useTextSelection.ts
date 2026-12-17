import { RefObject, useEffect, useState } from "react";

import { getRange } from "../contexts/tools/utils";

/**
 * Tracks the text selected inside the PDF page (`pageRef`): every `selectionchange` whose range starts and ends in the
 * page replaces `currentRange`; a selection outside the page is ignored (the previous range is kept).
 */
export const useTextSelection = (pageRef: RefObject<HTMLElement | null>) => {
	const [currentRange, setCurrentRange] = useState<Range | undefined>(undefined);

	const removeSelection = () => window.getSelection()?.removeAllRanges();

	useEffect(() => {
		const handleSelectionChange = () => {
			const range = getRange();

			if (!range || !pageRef.current) {
				return;
			}

			const startInPage = pageRef.current.contains(range.startContainer);
			const endInPage = pageRef.current.contains(range.endContainer);

			if (!startInPage || !endInPage) {
				return;
			}

			setCurrentRange(range);
		};

		document.addEventListener("selectionchange", handleSelectionChange);

		return () => {
			document.removeEventListener("selectionchange", handleSelectionChange);
		};
	}, []);

	return ({ currentRange, removeSelection, setCurrentRange });
};
