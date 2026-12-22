import { expect, type Locator, type Page } from "@playwright/test";

import { dropFiles, type DroppedFile } from "../support/dropFiles";
import { EN } from "../support/i18n";
import { pickOption } from "../support/select";

type Translations = typeof EN;
type Tool = "highlight" | "underline" | "brush" | "note" | "vocabulary";

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A preparation (list + editor): folders tree, PDF editor and its tools, vocabulary table. */
export class PreparationPage {
	readonly title: Locator;
	readonly fileDisplayer: Locator;
	readonly pdfText: Locator;
	readonly tools: Locator;
	readonly saveButton: Locator;
	readonly saveError: Locator;
	readonly languagesModal: Locator;
	readonly vocabularyModal: Locator;
	readonly vocabularyRows: Locator;
	readonly noteInput: Locator;

	constructor(private readonly page: Page, private readonly t: Translations = EN) {
		// The title is edited in the app header
		this.title = page.locator(".header-preparation-data input");
		this.fileDisplayer = page.locator(".file-displayer");
		this.pdfText = page.locator(".react-pdf__Page__textContent");
		this.tools = page.locator(".pdf-tools");
		// Its title becomes the error message after a failed save
		this.saveButton = this.tools.getByRole("button", {
			name: new RegExp(`^(${escapeRegExp(t.actions.save)}|${escapeRegExp(t.preparations.saveError)})$`),
		});
		this.saveError = page.getByRole("alert").filter({ hasText: t.preparations.saveError });
		this.languagesModal = page.locator(".files-languages-tree__modal");
		this.vocabularyModal = page.locator(".vocabulary-confirmation");
		this.vocabularyRows = page.locator(".vocabulary-table tbody tr");
		this.noteInput = page.getByPlaceholder(t.notes.placeholder);
	}

	// ---------- Navigation ----------
	/** Without any preparation the editor of a new one is shown directly, otherwise through the "new" link */
	async createNew() {
		const newLink = this.page.getByRole("link", { name: this.t.preparations.new });
		await expect(newLink.or(this.title)).toBeVisible();
		if (await newLink.isVisible()) await newLink.click();
		await expect(this.title).toHaveValue("Default title");
	}
	tab(name: "folders" | "vocabulary") {
		return (this.page.getByRole("tab", { name: name === "folders" ? this.t.folders.label : this.t.vocabulary.label }));
	}
	listItem(title: string) {
		return (this.page.locator(".preparations-list").getByRole("heading", { name: title }));
	}
	/** Opens a saved preparation from the list (accordion item, then its summary). */
	async open(title: string) {
		await this.page.locator(".preparations-list .accordion-item__header", { hasText: title }).click();
		await this.page.locator(".preparation-content").filter({ visible: true }).first().click();
		await expect(this.title).toHaveValue(title);
	}
	/** Shows the editing tools of a saved preparation (the pencil button of the read-only mode, when present). */
	async enableEditing() {
		const editButton = this.page.locator(".pdf-edit");
		await expect(editButton.or(this.saveButton)).toBeVisible();
		if (await editButton.isVisible()) await editButton.click();
		await expect(this.saveButton).toBeVisible();
	}

	// ---------- Files ----------
	async drop(files: ReadonlyArray<DroppedFile>) {
		await dropFiles(this.fileDisplayer, files);
	}
	/** Assigns `language` (autonym, e.g. "English") to the given files in the modal opened after a drop, then closes it. */
	async assignLanguage(language: string, fileNames: Array<string>) {
		await expect(this.languagesModal).toBeVisible();
		await pickOption(this.languagesModal.getByRole("combobox"), language);
		for (const name of fileNames) {
			await this.languagesModal.getByRole("checkbox", { name }).check();
		}
		await this.languagesModal.getByRole("button", { name: this.t.actions.apply }).click();
		await this.languagesModal.locator(".files-languages-tree__header button").click();
		await expect(this.languagesModal).toBeHidden();
	}
	fileNode(name: string) {
		return (this.page.locator(".folders-explorer__item", { hasText: name }));
	}
	/** Opens a file in the PDF editor and waits for pdf.js to render its text layer (slower on a loaded machine). */
	async openFile(name: string) {
		await this.fileNode(name).click();
		await expect(this.pdfText.locator("span").first()).toBeVisible({ timeout: 20_000 });
	}

	// ---------- Editor ----------
	tool(tool: Tool) {
		return (this.tools.getByRole("button", { name: this.t.files.editor.tools[tool], exact: true }));
	}

	/**
	 * Selects `text` inside the PDF text layer. A mouse drag over pdf.js' absolutely positioned spans is pixel-dependent,
	 * so the selection is set with the Selection API: the app listens to `selectionchange`, exactly like for a real drag.
	 */
	async selectText(text: string) {
		await this.pdfText.locator("span", { hasText: text }).first().waitFor();
		await this.page.evaluate((target) => {
			const span = [...document.querySelectorAll(".react-pdf__Page__textContent span")].find((element) => element.textContent?.includes(target));
			const node = span?.firstChild;
			if (!node?.textContent) throw new Error(`"${target}" is not in the PDF text layer`);

			const start = node.textContent.indexOf(target);
			const range = document.createRange();
			range.setStart(node, start);
			range.setEnd(node, start + target.length);

			const selection = window.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
		}, text);
	}

	/** Applies a selection tool to `text` and deselects the tool again. */
	async annotate(tool: "highlight" | "underline", text: string) {
		await this.selectText(text);
		await this.tool(tool).click();
		await this.tool(tool).click();
	}

	async addNote(text: string, content: string) {
		await this.selectText(text);
		await this.tool("note").click();
		await this.noteInput.fill(content);
		await this.noteInput.press("Enter");
	}

	/** Creates a vocabulary term from `text` (the file must have a language) and confirms the language to translate it. */
	async addVocabularyTerm(text: string) {
		await this.selectText(text);
		await this.tool("vocabulary").click();
		await expect(this.vocabularyModal).toBeVisible();
		await expect(this.vocabularyModal.getByLabel(this.t.vocabulary.expression)).toHaveValue(text);
		await this.vocabularyModal.getByRole("button", { name: this.t.actions.translate }).click();
		await expect(this.vocabularyModal).toBeHidden();
	}

	async undo() {
		await this.tools.getByRole("button", { name: this.t.files.editor.tools.backward }).click();
	}

	note(content: string) {
		return (this.page.locator(".document-note").getByRole("button", { name: content }));
	}
	vocabularyRow(text: string) {
		return (this.vocabularyRows.filter({ hasText: text }));
	}

	/**
	 * Counts the painted pixels of the annotations canvas over the bounding box of `text` in the text layer:
	 * > 0 when the text is highlighted / underlined, 0 otherwise.
	 */
	async annotatedPixelsOver(text: string): Promise<number> {
		return (this.page.evaluate((target) => {
			const span = [...document.querySelectorAll(".react-pdf__Page__textContent span")].find((element) => element.textContent?.includes(target));
			const canvas = document.querySelector<HTMLCanvasElement>(".pdf-editor__canvas");
			if (!span || !canvas) return (0);

			const textRect = span.getBoundingClientRect();
			const canvasRect = canvas.getBoundingClientRect();
			const scaleX = canvas.width / canvasRect.width;
			const scaleY = canvas.height / canvasRect.height;
			const x = Math.max(0, Math.floor((textRect.left - canvasRect.left) * scaleX));
			const y = Math.max(0, Math.floor((textRect.top - canvasRect.top) * scaleY));
			const width = Math.max(1, Math.floor(textRect.width * scaleX));
			const height = Math.max(1, Math.floor(textRect.height * scaleY));

			const { data } = canvas.getContext("2d")!.getImageData(x, y, width, height);
			let painted = 0;
			for (let index = 3; index < data.length; index += 4) {
				if (data[index] > 0) painted++;
			}

			return (painted);
		}, text));
	}

	async save() {
		await this.saveButton.click();
	}
	/**
	 * Saves a new preparation: once everything is uploaded the app opens it from the list (`pid` in the URL).
	 */
	async saveNew() {
		await this.save();
		await expect(this.page).toHaveURL(/[?&]pid=/);
	}
	/**
	 * Saves an existing preparation and waits for the save to end. `isSaving` is set in the click handler, which
	 * React renders before `click()` resolves, so the button is already disabled when the assertion starts.
	 */
	async saveAndWait() {
		await this.save();
		await expect(this.saveButton).toBeEnabled();
	}
}
