import { decryptField } from "../fixtures/crypto";
import { expect, PASSWORD, test } from "../fixtures/test";
import { EN } from "../support/i18n";

test.describe("Workspaces", () => {
	test("a new user creates a workspace with work languages and a native language", async ({ auth, backend, page, shell, workspaceCreator }) => {
		await auth.gotoSignup();
		await auth.signUp("onboarding@leonor.test", PASSWORD);
		await expect(page).toHaveURL(/\/en\/workspace$/);

		await workspaceCreator.create({ languages: ["Deutsch", "Español"], native: "Español" });

		await expect(page).toHaveURL(/\/en\/home$/);
		const languages = page.locator(".home .languages");
		await expect(languages.locator(".language")).toHaveText(["Deutsch", "Español"]);
		await expect(languages.locator(".language.selected")).toHaveText("Español");

		expect(backend.workspaces).toHaveLength(1);
		const [workspace] = backend.workspaces;
		expect(workspace).toMatchObject({ languages: ["de", "es"], nativeLanguage: "es" });
		// The default name is encrypted with the user's key before leaving the browser
		expect(await decryptField(await backend.keyOf("onboarding@leonor.test"), workspace.name)).toBe("Default");

		await shell.goTo("workspaces");
		await expect(page.locator(".workspace-container")).toHaveCount(1);
	});

	test("renames a workspace", async ({ backend, page, shell, signIn, user, workspaces }) => {
		await signIn();
		await shell.goTo("workspaces");
		await expect(workspaces.card(user.workspaceName)).toBeVisible();

		await workspaces.rename(user.workspaceName, "Brussels assignments");

		await expect(workspaces.card("Brussels assignments")).toBeVisible();
		await expect(page.getByRole("button", { name: EN.actions.update })).toBeHidden();
		const stored = backend.workspaces.find((item) => item.id === user.workspace.id)!;
		expect(await decryptField(await backend.keyOf(user.email), stored.name)).toBe("Brussels assignments");

		// Persisted (and decrypted again) after a reload
		await page.reload();
		await shell.unlock(user.password);
		await shell.goTo("workspaces");
		await expect(workspaces.card("Brussels assignments")).toBeVisible();
	});
});
