import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, Mock, vi } from "vitest";

import { makeAuthValue, renderWithProviders } from "@/test/render";

import { Settings } from "./Settings";

/** Pastes the value: typing long passwords and recovery keys key by key is too slow under a loaded test run. */
const fillField = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, value: string) => {
	await user.click(field);
	await user.paste(value);
};

const CURRENT_PASSWORD = "the current passphrase";
const NEW_PASSWORD = "a brand new long passphrase";

const getSection = (title: string) => within(screen.getByRole("heading", { name: title }).closest("section")!);

describe("Settings", () => {
	let fetchMock: Mock;

	beforeEach(() => {
		// Every request goes through AuthProvider (mocked here): the page must never call the API itself
		fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
	});

	describe("change password", () => {
		const fillPasswordForm = async (current: string, next: string, confirmation: string) => {
			const user = userEvent.setup();
			const form = getSection("Change password");
			await fillField(user, form.getByLabelText("Current password"), current);
			await fillField(user, form.getByLabelText("New password"), next);
			await fillField(user, form.getByLabelText("Confirm the new password"), confirmation);
			await user.click(form.getByRole("button", { name: "Change my password" }));

			return (form);
		};

		it("keeps the button disabled until every field is filled", async () => {
			const user = userEvent.setup();
			renderWithProviders(<Settings />, { route: "/en/settings" });
			const form = getSection("Change password");

			expect(form.getByRole("button", { name: "Change my password" })).toBeDisabled();
			await fillField(user, form.getByLabelText("Current password"), CURRENT_PASSWORD);
			await fillField(user, form.getByLabelText("New password"), NEW_PASSWORD);
			expect(form.getByRole("button", { name: "Change my password" })).toBeDisabled();
		});

		it("refuses a new password breaking the policy", async () => {
			const auth = makeAuthValue();
			renderWithProviders(<Settings />, { auth, route: "/en/settings" });

			const form = await fillPasswordForm(CURRENT_PASSWORD, "too short", "too short");

			expect(form.getByRole("alert")).toHaveTextContent("Your password must have at least 12 characters");
			expect(auth.changePassword).not.toHaveBeenCalled();
		});

		it("refuses a confirmation different from the new password", async () => {
			const auth = makeAuthValue();
			renderWithProviders(<Settings />, { auth, route: "/en/settings" });

			const form = await fillPasswordForm(CURRENT_PASSWORD, NEW_PASSWORD, `${NEW_PASSWORD}!`);

			expect(form.getByRole("alert")).toHaveTextContent("The two passwords are different");
			expect(auth.changePassword).not.toHaveBeenCalled();
		});

		it("changes the password, confirms it and clears the fields", async () => {
			const auth = makeAuthValue();
			renderWithProviders(<Settings />, { auth, route: "/en/settings" });

			const form = await fillPasswordForm(CURRENT_PASSWORD, NEW_PASSWORD, NEW_PASSWORD);

			expect(await form.findByRole("status")).toHaveTextContent("Your password has been changed.");
			expect(auth.changePassword).toHaveBeenCalledWith(CURRENT_PASSWORD, NEW_PASSWORD);
			expect(form.getByLabelText("Current password")).toHaveValue("");
			expect(form.getByLabelText("New password")).toHaveValue("");
			expect(auth.signout).not.toHaveBeenCalled();
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it("says when the current password is wrong, without signing out", async () => {
			const auth = makeAuthValue({
				changePassword: vi.fn().mockResolvedValue({ message: "wrong_credentials", success: false }),
			});
			renderWithProviders(<Settings />, { auth, route: "/fr/settings" });
			const user = userEvent.setup();
			const form = getSection("Changer de mot de passe");
			await fillField(user, form.getByLabelText("Mot de passe actuel"), "not the password");
			await fillField(user, form.getByLabelText("Nouveau mot de passe"), NEW_PASSWORD);
			await fillField(user, form.getByLabelText("Confirmez le nouveau mot de passe"), NEW_PASSWORD);
			await user.click(form.getByRole("button", { name: "Changer mon mot de passe" }));

			expect(await form.findByRole("alert")).toHaveTextContent("Votre mot de passe actuel est incorrect");
			expect(form.queryByRole("status")).not.toBeInTheDocument();
			expect(auth.signout).not.toHaveBeenCalled();
		});
	});

	describe("recovery key", () => {
		it("shows when the recovery key was created and the data loss warning", () => {
			renderWithProviders(<Settings />, { auth: makeAuthValue({ recoveryKeyCreatedAt: "2026-12-22T12:00:00.000Z" }), route: "/en/settings" });
			const section = getSection("Recovery key");

			expect(section.getByText("Recovery key created on 22/12/2026")).toBeInTheDocument();
			expect(section.getByText(/your documents cannot be recovered/)).toBeInTheDocument();
		});

		it("says there is no recovery key yet for a legacy account", () => {
			renderWithProviders(<Settings />, { route: "/en/settings" });

			expect(getSection("Recovery key").getByText(/No recovery key yet/)).toBeInTheDocument();
		});

		it("asks the current password to generate a new recovery key", async () => {
			const user = userEvent.setup();
			const auth = makeAuthValue({ recoveryKeyCreatedAt: "2026-12-22T12:00:00.000Z" });
			renderWithProviders(<Settings />, { auth, route: "/en/settings" });
			const section = getSection("Recovery key");
			const submit = section.getByRole("button", { name: "Generate a new recovery key" });

			expect(submit).toBeDisabled();
			await fillField(user, section.getByLabelText("Current password"), CURRENT_PASSWORD);
			await user.click(submit);

			expect(auth.replaceRecoveryKey).toHaveBeenCalledWith(CURRENT_PASSWORD);
			expect(section.getByLabelText("Current password")).toHaveValue("");
		});

		it("says when the current password is wrong", async () => {
			const user = userEvent.setup();
			const auth = makeAuthValue({ replaceRecoveryKey: vi.fn().mockResolvedValue({ message: "wrong_credentials", success: false }) });
			renderWithProviders(<Settings />, { auth, route: "/en/settings" });
			const section = getSection("Recovery key");

			await fillField(user, section.getByLabelText("Current password"), "not the password");
			await user.click(section.getByRole("button", { name: "Generate a new recovery key" }));

			expect(await section.findByRole("alert")).toHaveTextContent("Your current password is not correct");
			expect(auth.signout).not.toHaveBeenCalled();
		});
	});
});
