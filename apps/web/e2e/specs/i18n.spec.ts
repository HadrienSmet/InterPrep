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
		await expect(page.getByRole("link", { name: FR.auth.toSignup })).toHaveAttribute("href", "/fr/signup");
	});

	test("a route without locale redirects to the default locale", async ({ page }) => {
		await page.goto("/signin");

		await expect(page).toHaveURL(/\/en\/signin$/);
		await expect(page.getByRole("heading", { name: EN.auth.signin })).toBeVisible();
	});

	test("switching the locale keeps the page and translates the app", async ({ page, shell, signIn }) => {
		await signIn();
		await shell.goTo("preparations");
		await expect(page).toHaveURL(/\/en\/preparations$/);

		await shell.localeSelect.selectOption("fr");

		await expect(page).toHaveURL(/\/fr\/preparations$/);
		const french = new AppShell(page, FR);
		await expect(french.navigation("preparations")).toBeVisible();
		await expect(french.signOutButton).toBeVisible();
		await expect(page.getByText(FR.preparations.empty)).toBeVisible();
		await expect(page.getByRole("link", { name: FR.preparations.new })).toBeVisible();
	});
});
