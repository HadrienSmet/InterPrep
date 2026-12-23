import JSZip from "jszip";

import { SMOKE_API_URL } from "../../playwright.smoke.config";
import { makePdf, PDF_PAGES } from "../fixtures/pdf";
import type { AppShell } from "../pages/AppShell";
import type { PreparationPage } from "../pages/PreparationPage";
import { EN } from "../support/i18n";
import { pickOption } from "../support/select";

import { createSmokePassword, expect, test } from "./fixtures";

/** Name the workspace creator gives to the first workspace */
const WORKSPACE_NAME = "Default title";
const SPARE_WORKSPACE_NAME = "Smoke spare workspace";
const TITLE = "Smoke climate briefing";
const FOLDER = "Briefing";
const FILE_NAMES = ["agenda.pdf", "background.pdf"];
const HIGHLIGHTED_TEXT = "renewable energy";
const NOTE = "Ask the speaker about the 2030 figures";
const TERM = "carbon neutrality";
const RECOVERY_KEY_FORMAT = /^([0-9A-Z]{4}-){6}[0-9A-Z]{2}$/;
/** Opt-in (staging variable SMOKE_SKIP_TRANSLATION=true) while the environment has no DeepL API access on purpose */
const SKIP_TRANSLATION = process.env.SMOKE_SKIP_TRANSLATION === "true";

/** The native-language cell holds the DeepL translation of the term. */
const expectTermTranslated = async (preparation: PreparationPage, timeout?: number) => {
	if (SKIP_TRANSLATION) {
		test.info().annotations.push({ type: "skipped check", description: "DeepL translation (SMOKE_SKIP_TRANSLATION)" });
		return;
	}
	await expect(preparation.vocabularyRow(TERM).locator("td").first().getByRole("button")).toHaveText(/\S/, { timeout });
};

/** Expands the dropped folder in the explorer (collapsed after a drop and after every load) unless already open. */
const expandFolder = async (preparation: PreparationPage) => {
	const firstFile = preparation.fileNode(FILE_NAMES[0]);
	await expect(preparation.fileNode(FOLDER)).toBeVisible();
	if (!(await firstFile.isVisible())) await preparation.fileNode(FOLDER).click();
	await expect(firstFile).toBeVisible();
};

/** Opens the saved preparation and its first file: the title, the PDF (from S3) and the note decrypt with the current key. */
const expectPreparationReadable = async (shell: AppShell, preparation: PreparationPage) => {
	await shell.goTo("preparations");
	await preparation.open(TITLE);
	await expandFolder(preparation);
	await preparation.openFile(FILE_NAMES[0]);
	await expect(preparation.pdfText).toContainText(HIGHLIGHTED_TEXT);
	await expect(preparation.note(NOTE)).toBeAttached();
};

/**
 * Staging smoke test (docs/development.md#staging-smoke-test): the key flows of the deployed app with its real API,
 * S3 bucket and DeepL, on a throwaway account. The steps share one page and run in order; each one also checks that
 * the page had no CSP violation and that no password or recovery key left the browser (fixtures.ts).
 */
test.describe.serial("Staging smoke test", () => {
	let password = "";
	let recoveryKey = "";

	test("1. signs up and shows the recovery key once", async ({ account, auth, page }) => {
		password = account.initialPassword;

		await auth.gotoSignup();
		await auth.signUp(account.email, password);
		recoveryKey = await auth.saveRecoveryKey();

		// Booleans only: a failure message must never print the key
		expect(RECOVERY_KEY_FORMAT.test(recoveryKey), "the recovery key has the expected format").toBe(true);
		account.rememberSecret(recoveryKey);
		await expect(page).toHaveURL(/\/en\/workspace$/);
	});

	test("2. after a reload the session is locked until the password is typed", async ({ page, shell }) => {
		await page.reload();

		await shell.unlock(password);
		await expect(page.getByText(EN.workspaces.onboarding.title)).toBeVisible();
	});

	test("3. creates a workspace (English and French, French native)", async ({ page, workspaceCreator, workspaces }) => {
		await workspaceCreator.create({ languages: ["English", "Français"], native: "Français" });

		await expect(page).toHaveURL(/\/en\/home(\?.*)?$/);
		await expect(workspaces.card(WORKSPACE_NAME)).toBeVisible();
	});

	test("4. creates a preparation from a dropped folder, annotates it, gets a DeepL translation and saves it", async ({ preparation, shell }) => {
		await shell.goTo("preparations");
		await preparation.createNew();
		await preparation.title.fill(TITLE);

		await preparation.drop([
			{ bytes: await makePdf(PDF_PAGES), path: `${FOLDER}/${FILE_NAMES[0]}` },
			{ bytes: await makePdf([["Background note", "adaptation fund"]]), path: `${FOLDER}/${FILE_NAMES[1]}` },
		]);
		await preparation.assignLanguage("English", FILE_NAMES);
		await expandFolder(preparation);
		await expect(preparation.fileNode(FILE_NAMES[1])).toBeVisible();
		await preparation.openFile(FILE_NAMES[0]);

		await preparation.annotate("highlight", HIGHLIGHTED_TEXT);
		await expect.poll(() => preparation.annotatedPixelsOver(HIGHLIGHTED_TEXT)).toBeGreaterThan(0);
		await preparation.addNote("Climate summit", NOTE);
		await expect(preparation.note(NOTE)).toBeVisible();
		await preparation.addVocabularyTerm(TERM);

		// Columns: native language (French, translated by DeepL), then English (the occurrence). Not asserted verbatim
		await preparation.tab("vocabulary").click();
		await expect(preparation.vocabularyRow(TERM)).toBeVisible();
		await expectTermTranslated(preparation, 60_000);
		await preparation.tab("folders").click();

		await preparation.saveNew();
		await expect(preparation.saveError).toBeHidden();
	});

	test("5. after a reload and unlock, files, annotations, note and term are restored", async ({ page, preparation, shell }) => {
		await page.reload();
		await shell.unlock(password);

		await expect(preparation.title).toHaveValue(TITLE);
		await expandFolder(preparation);
		for (const name of FILE_NAMES) {
			await expect(preparation.fileNode(name)).toBeVisible();
		}
		await expect(preparation.pdfText).toContainText(HIGHLIGHTED_TEXT);
		await expect.poll(() => preparation.annotatedPixelsOver(HIGHLIGHTED_TEXT)).toBeGreaterThan(0);
		await expect(preparation.note(NOTE)).toBeAttached();

		await preparation.tab("vocabulary").click();
		await expect(preparation.vocabularyRows).toHaveCount(1);
		await expectTermTranslated(preparation);
	});

	test("6. the dictionary lists the term and exports it to Excel", async ({ dictionary, page, shell }) => {
		await shell.goTo("dictionary");
		await expect(dictionary.rows).toHaveCount(1);
		await expect(dictionary.row(TERM)).toBeVisible();

		const [download] = await Promise.all([page.waitForEvent("download"), dictionary.exportButton.click()]);

		expect(download.suggestedFilename()).toBe("vocabulary.xlsx");
		// An .xlsx is a zip: its shared strings hold the cell texts
		const chunks: Array<Uint8Array<ArrayBuffer>> = [];
		for await (const chunk of await download.createReadStream()) chunks.push(chunk as Uint8Array<ArrayBuffer>);
		const workbook = await JSZip.loadAsync(new Blob(chunks).arrayBuffer());
		expect(await workbook.file("xl/sharedStrings.xml")!.async("string")).toContain(TERM);
	});

	test("7. changes the password: the old one is refused, the new one signs in and the data stays readable", async ({ account, auth, page, preparation, settings, shell }) => {
		const previousPassword = password;
		const newPassword = createSmokePassword();
		account.rememberSecret(newPassword);

		await shell.goTo("settings");
		await settings.changePassword(previousPassword, newPassword);
		await settings.expectPasswordChanged();
		password = newPassword;

		await shell.signOut();
		await expect(page).toHaveURL(/\/en\/auth(\?mode=signin)?$/);
		await auth.signIn(account.email, previousPassword);
		await expect(auth.error).toHaveText(EN.auth.errors.wrong_credentials);
		await auth.signIn(account.email, password);
		// Back to the page the user signed out from
		await expect(page).toHaveURL(/\/en\/settings$/);

		await expectPreparationReadable(shell, preparation);
	});

	test("8. recovers the account with the saved recovery key: a new key is shown and the data stays readable", async ({ account, auth, page, preparation, recovery, shell }) => {
		const recoveredPassword = createSmokePassword();
		account.rememberSecret(recoveredPassword);

		await shell.signOut();
		await recovery.goto();
		await recovery.recover(account.email, recoveryKey, recoveredPassword);

		await expect(auth.recoveryKeyModal).toContainText(EN.auth.recoveryKey.recoveryNotice, { timeout: 60_000 });
		const newRecoveryKey = await auth.saveRecoveryKey();
		expect(RECOVERY_KEY_FORMAT.test(newRecoveryKey), "the new recovery key has the expected format").toBe(true);
		expect(newRecoveryKey === recoveryKey, "the recovery key was replaced").toBe(false);
		account.rememberSecret(newRecoveryKey);
		password = recoveredPassword;
		recoveryKey = newRecoveryKey;
		await expect(page).toHaveURL(/\/en\/home(\?.*)?$/);

		await expectPreparationReadable(shell, preparation);
	});

	test("9. deletes the workspace with its preparation and files", async ({ page, shell, workspaces }) => {
		await shell.goTo("home");
		await expect(workspaces.card(WORKSPACE_NAME)).toBeVisible();

		// The last workspace cannot be deleted: a spare one is created first (removed with the account by cleanup.sql)
		await page.getByLabel(EN.workspaces.create.inputs.title.label, { exact: true }).fill(SPARE_WORKSPACE_NAME);
		await pickOption(page.getByLabel(EN.workspaces.create.inputs.languages.label, { exact: true }), "English");
		await page.locator(".workspace-form .workspace-languages .language", { hasText: "English" }).click();
		await page.getByRole("button", { name: EN.workspaces.new }).click();
		await expect(workspaces.card(SPARE_WORKSPACE_NAME)).toBeVisible();

		const deletion = page.waitForResponse((response) => (
			response.request().method() === "DELETE" && response.url().startsWith(`${SMOKE_API_URL}/workspaces/`)
		));
		await workspaces.deleteWorkspace(WORKSPACE_NAME);

		expect((await deletion).ok(), "DELETE /workspaces/:id succeeded").toBe(true);
		await expect(workspaces.card(WORKSPACE_NAME)).toHaveCount(0);
		await expect(workspaces.cards).toHaveCount(1);
	});
});
