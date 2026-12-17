import { PropsWithChildren, useEffect, useMemo, useRef, useState } from "react";

import { ActionColor, FileAction, HistoryAction } from "@repo/types";

import { useColorPanel } from "@/modules/colorPanel";
import { useFoldersActions, useFoldersManager } from "@/modules/folders";
import { useVocabulary } from "@/modules/vocabulary";

import { usePdfFile } from "../file";

import {
	appendHistoryAction,
	computePageActions,
	DEFAULT_HISTORY_INDEX,
	findCreatedTermId,
	findNoteActionIndex,
	getAppliedIndex,
	getSavedPageElements,
	getVocabularyChanges,
	isSameNote,
	setNoteTextInAction,
	setNoteTextInResources,
} from "./historyState";
import { PdfHistoryContext, PdfHistoryContextType } from "./PdfHistoryContext";

/**
 * Responsible to update the folders structure and the vocabulary on user actions.
 * Pure history logic (page actions computation, vocabulary side effects, note edition) lives in ./historyState.
 */
export const PdfHistoryProvider = ({ children }: PropsWithChildren) => {
	const [historyIndex, setHistoryIndex] = useState<number>(DEFAULT_HISTORY_INDEX);
	const [savedElements, setSavedElements] = useState<FileAction | null>(null);
	const [userActions, setUserActions] = useState<Array<HistoryAction>>([]);
	const [version, setVersion] = useState(0);

	const { colorPanel } = useColorPanel();
	const { getFileActions, getPageActions, updatePageActions } = useFoldersActions();
	const { selectedFile } = useFoldersManager();
	const { pageIndex } = usePdfFile();
	const { addToVocabulary, groupedVocabulary, remove } = useVocabulary();

	const shouldUpdateRef = useRef(false);
	const prevIndexRef = useRef<number>(DEFAULT_HISTORY_INDEX);

	const backward = () => {
		shouldUpdateRef.current = true;
		setHistoryIndex((state) => Math.max(-1, state - 1));
	};
	const forward = () => {
		shouldUpdateRef.current = true;
		setHistoryIndex((state) => Math.min(userActions.length, state + 1));
	};
	const pushAction = (action: HistoryAction) => {
		const next = appendHistoryAction(userActions, historyIndex, action);

		setHistoryIndex(next.historyIndex);
		shouldUpdateRef.current = true;
		setUserActions(next.userActions);
	};
	const updateNoteInHistory = (
		color: ActionColor,
		id: string,
		text: string,
	) => {
		const userActionIndex = findNoteActionIndex(userActions, color, id, colorPanel);

		// Updating unsaved action
		if (userActionIndex !== -1) {
			shouldUpdateRef.current = true;
			setUserActions((state) => setNoteTextInAction(state, userActionIndex, text));

			return;
		}

		const isSavedNote = savedElements?.generatedResources?.some((resource) => isSameNote(resource, id, color, colorPanel)) ?? false;

		// Updating a saved Element
		if (isSavedNote) {
			setSavedElements((prev) => {
				if (!prev) return (prev);

				return ({ ...prev, generatedResources: setNoteTextInResources(prev.generatedResources ?? [], color, id, text, colorPanel) });
			});

			if (!selectedFile.fileInStructure) {
				return;
			}

			const fileId = selectedFile.fileInStructure.id;
			const pageActions = getPageActions(fileId, pageIndex);

			updatePageActions(fileId, pageIndex, {
				...pageActions,
				generatedResources: setNoteTextInResources(pageActions.generatedResources ?? [], color, id, text, colorPanel),
			});
		}
	};

	// Reseting the history state and saving the elements coming from the folders structure
	useEffect(() => {
		setHistoryIndex(DEFAULT_HISTORY_INDEX);
		setUserActions([]);

		const file = selectedFile.fileInStructure;
		setSavedElements(getSavedPageElements(file ? getFileActions(file.id) : {}, pageIndex));
		prevIndexRef.current = DEFAULT_HISTORY_INDEX;
	}, [selectedFile.path, pageIndex]);

	// Responsible to update the folders structure on history actions
	useEffect(() => {
		const file = selectedFile.fileInStructure;
		if (!file || !shouldUpdateRef.current || !savedElements) return;

		const appliedIndex = getAppliedIndex(historyIndex, userActions);
		const { toAdd, toRemove } = getVocabularyChanges(userActions, prevIndexRef.current, appliedIndex);

		for (const term of toAdd) {
			// Might need to wait
			addToVocabulary({
				color: term.color,
				pdfFileId: file.id,
				...term.occurrence,
			});
		}
		const liveTerms = groupedVocabulary.flatMap((group) => group.terms);
		for (const term of toRemove) {
			// Unsaved terms use their text as id; saved ones (action made before a save) their server id (B21)
			const termId = findCreatedTermId(liveTerms, term, file.id);
			if (termId) remove(term.color, termId);
		}

		updatePageActions(file.id, pageIndex, computePageActions(savedElements, userActions, appliedIndex));

		prevIndexRef.current = appliedIndex;
		shouldUpdateRef.current = false;

		setVersion((state) => state + 1);
	}, [
		historyIndex,
		savedElements,
		userActions,
		selectedFile.fileInStructure,
	]);

	const isUpToDate = useMemo(() => historyIndex === userActions.length - 1, [historyIndex, userActions]);

	const value: PdfHistoryContextType = {
		backward,
		forward,
		isUpToDate,
		historyIndex,
		pushAction,
		updateNoteInHistory,
		version,
	};

	return (
		<PdfHistoryContext.Provider value={value}>
			{children}
		</PdfHistoryContext.Provider>
	);
};
