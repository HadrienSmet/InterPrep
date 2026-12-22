import { expect, test } from "../fixtures/test";
import { AppShell } from "../pages/AppShell";
import { AuthPage } from "../pages/AuthPage";
import { EN, FR } from "../support/i18n";

test.describe("Internationalisation", () => {
	test("French routes render the French interface", async ({ page }) => {
		await new AuthPage(page, FR).gotoSignin("fr");

		await expect(page.getByRole("heading", { name: FR.auth.signin })).toBeVisible();
		await expect(page.getByLabel(FR.auth.email.label)).toBeVisible();
		await expect(page.getByRole("button", { name: FR.auth.signingIn })).toBeVisible();
		await expect(page.getByRole("link", { name: FR.auth.toSignup })).toHaveAttribute("href", "/fr/auth?mode=signup");
	});

	test("a route without locale redirects to the default locale", async ({ page }) => {
		await page.goto("/signin");

		await expect(page).toHaveURL(/\/en\/auth\?mode=signin$/);
		await expect(page.getByRole("heading", { name: EN.auth.signin })).toBeVisible();
	});

	test("switching the locale keeps the page and translates the app", async ({ page, shell, signIn }) => {
		await signIn();
		// The locale select is on the settings page
		await shell.goTo("settings");
		await expect(page).toHaveURL(/\/en\/settings$/);

		await shell.selectLocale("fr");

		await expect(page).toHaveURL(/\/fr\/settings$/);
		const french = new AppShell(page, FR);
		await expect(french.signOutButton).toBeVisible();
		await french.goTo("preparations");
		await expect(page).toHaveURL(/\/fr\/preparations\/new(\?.*)?$/);
		// Without any preparation, the editor of a new one is shown
		await expect(french.navigation("preparations")).toBeVisible();
		await expect(page.getByRole("tab", { name: FR.folders.label })).toBeVisible();
	});
});
