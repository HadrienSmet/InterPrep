import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LANGUAGES_STATE, LanguagesState } from "@/modules/folders/contexts/manager/FoldersManagerContext";

import { useVocabularyLanguageConfirmation } from "./useVocabularyLanguageConfirmation";

vi.mock("@/modules/folders", async () => (await import("@/modules/folders/contexts/manager/FoldersManagerContext")));

type Props = { readonly fileLanguage: string | undefined; readonly languagesState: LanguagesState; };

const makeRange = () => {
	const element = document.createElement("p");
	element.textContent = "neutrality pledge";
	document.body.appendChild(element);
	const range = document.createRange();
	range.selectNodeContents(element);

	return (range);
};
const renderConfirmation = (initialProps: Props) => {
	const onReady = vi.fn();
	const setLanguagesState = vi.fn();
	const hook = renderHook((props: Props) => useVocabularyLanguageConfirmation({ ...props, onReady, setLanguagesState }), { initialProps });

	return ({ ...hook, onReady, setLanguagesState });
};

describe("useVocabularyLanguageConfirmation (A6)", () => {
	it("opens the mandatory languages modal when the file has no language, then retries once it is defined", () => {
		const { onReady, rerender, result, setLanguagesState } = renderConfirmation({ fileLanguage: undefined, languagesState: LANGUAGES_STATE.NULL });

		let language: string | undefined;
		act(() => {
			language = result.current.requestLanguage(makeRange());
		});

		expect(language).toBeUndefined();
		expect(setLanguagesState).toHaveBeenCalledWith(LANGUAGES_STATE.MANDATORY);
		expect(onReady).not.toHaveBeenCalled();

		// The modal is open, then the language is assigned and the modal closed
		rerender({ fileLanguage: undefined, languagesState: LANGUAGES_STATE.MANDATORY });
		rerender({ fileLanguage: "en", languagesState: LANGUAGES_STATE.MANDATORY });
		expect(onReady).not.toHaveBeenCalled();
		rerender({ fileLanguage: "en", languagesState: LANGUAGES_STATE.NULL });

		expect(onReady).toHaveBeenCalled();
	});

	it("asks to confirm the file language (keeping the selection), then gives the confirmed language", () => {
		const { onReady, result } = renderConfirmation({ fileLanguage: "en", languagesState: LANGUAGES_STATE.NULL });
		const range = makeRange();

		act(() => {
			expect(result.current.requestLanguage(range)).toBeUndefined();
		});

		expect(result.current.languageToConfirm).toBe("en");
		expect(result.current.vocabularyBaseRange?.toString()).toBe("neutrality pledge");
		expect(result.current.vocabularyBaseRange).not.toBe(range);

		onReady.mockClear();
		act(() => {
			result.current.setLanguageToUse("fr");
		});
		expect(onReady).toHaveBeenCalled();

		let language: string | undefined;
		act(() => {
			language = result.current.requestLanguage(range);
		});
		expect(language).toBe("fr");

		act(() => {
			result.current.complete();
		});
		expect(result.current.vocabularyBaseRange).toBeUndefined();
		// The next term asks again
		act(() => {
			expect(result.current.requestLanguage(range)).toBeUndefined();
		});
	});

	it("cancel resets the flow and closes the languages modal", () => {
		const { onReady, result, setLanguagesState } = renderConfirmation({ fileLanguage: "en", languagesState: LANGUAGES_STATE.NULL });
		act(() => {
			result.current.requestLanguage(makeRange());
		});
		onReady.mockClear();

		act(() => {
			result.current.cancel();
		});

		expect(result.current.languageToConfirm).toBeUndefined();
		expect(result.current.vocabularyBaseRange).toBeUndefined();
		expect(setLanguagesState).toHaveBeenLastCalledWith(LANGUAGES_STATE.NULL);
		expect(onReady).not.toHaveBeenCalled();
	});
});
