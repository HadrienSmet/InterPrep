import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, Mock, vi } from "vitest";

import { TEST_RECOVERY_KEY_FORMATTED } from "@/test/crypto";
import { makeAuthValue, renderWithProviders } from "@/test/render";

import { Recovery } from "./Recovery";

/** Pastes the value: typing long passwords and recovery keys key by key is too slow under a loaded test run. */
const fillField = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, value: string) => {
	await user.click(field);
	await user.paste(value);
};

const EMAIL = "interpreter@mail.com";
const NEW_PASSWORD = "a passphrase chosen after forgetting";

const fillForm = async ({ confirmation = NEW_PASSWORD, recoveryKey = TEST_RECOVERY_KEY_FORMATTED }: { confirmation?: string; recoveryKey?: string; } = {}) => {
	const user = userEvent.setup();
	await fillField(user, screen.getByLabelText("Email"), EMAIL);
	await fillField(user, screen.getByLabelText("Your recovery key"), recoveryKey);
	await fillField(user, screen.getByLabelText("New password"), NEW_PASSWORD);
	await fillField(user, screen.getByLabelText("Confirm the new password"), confirmation);
	await user.click(screen.getByRole("button", { name: "Set my new password" }));
};

describe("Recovery", () => {
	let fetchMock: Mock;

	beforeEach(() => {
		// Every request goes through AuthProvider (mocked here): the page must never call the API itself
		fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
	});

	it("shows a field error for a malformed recovery key, without any request", async () => {
		const auth = makeAuthValue({ isAuthenticated: false });
		renderWithProviders(<Recovery />, { auth, route: "/en/auth?mode=recover" });

		await fillForm({ recoveryKey: "ABCD-EFGH" });

		expect(screen.getByText(/This is not a valid recovery key/)).toBeInTheDocument();
		expect(auth.recover).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("refuses a confirmation different from the new password", async () => {
		const auth = makeAuthValue({ isAuthenticated: false });
		renderWithProviders(<Recovery />, { auth, route: "/en/auth?mode=recover" });

		await fillForm({ confirmation: "something else entirely" });

		expect(screen.getByText("The two passwords are different")).toBeInTheDocument();
		expect(auth.recover).not.toHaveBeenCalled();
	});

	it("shows one generic error when the recovery is refused", async () => {
		const auth = makeAuthValue({
			isAuthenticated: false,
			recover: vi.fn().mockResolvedValue({ message: "recovery_failed", success: false }),
		});
		renderWithProviders(<Recovery />, { auth, route: "/en/auth?mode=recover" });

		await fillForm();

		expect(await screen.findByRole("alert")).toHaveTextContent("Recovery failed: check your email and your recovery key");
		expect(screen.getByTestId("location")).toHaveTextContent("/en/auth");
	});

	it("recovers through AuthProvider, then goes home where the new recovery key is shown", async () => {
		const auth = makeAuthValue({ isAuthenticated: false });
		renderWithProviders(<Recovery />, { auth, route: "/fr/auth?mode=recover" });
		const user = userEvent.setup();

		await fillField(user, screen.getByLabelText("Email"), EMAIL);
		await fillField(user, screen.getByLabelText("Votre clé de récupération"), TEST_RECOVERY_KEY_FORMATTED.toLowerCase());
		await fillField(user, screen.getByLabelText("Nouveau mot de passe"), NEW_PASSWORD);
		await fillField(user, screen.getByLabelText("Confirmez le nouveau mot de passe"), NEW_PASSWORD);
		await user.click(screen.getByRole("button", { name: "Définir mon nouveau mot de passe" }));

		expect(auth.recover).toHaveBeenCalledWith(EMAIL, TEST_RECOVERY_KEY_FORMATTED.toLowerCase(), NEW_PASSWORD);
		await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/fr\/$/));
	});

	it("switches back to the sign in mode", () => {
		renderWithProviders(<Recovery />, { auth: makeAuthValue({ isAuthenticated: false }), route: "/en/auth?mode=recover" });

		expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/en/auth?mode=signin");
	});
});
