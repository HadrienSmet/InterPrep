import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { TEST_RECOVERY_KEY_FORMATTED } from "@/test/crypto";
import { AuthContextValue, makeAuthValue, renderWithProviders } from "@/test/render";

import { RECOVERY_KEY_FILE_NAME, RecoveryKeyModal } from "./RecoveryKeyModal";

const renderWithKey = (overrides: Partial<AuthContextValue> = {}, route = "/en") => {
	const auth = makeAuthValue({ pendingRecoveryKey: { formatted: TEST_RECOVERY_KEY_FORMATTED, reason: "signup" }, ...overrides });
	renderWithProviders(<RecoveryKeyModal />, { auth, route });

	return (auth);
};

describe("RecoveryKeyModal", () => {
	it("renders nothing without a pending recovery key", () => {
		renderWithProviders(<RecoveryKeyModal />, { auth: makeAuthValue() });

		expect(screen.queryByRole("heading", { name: "Your recovery key" })).not.toBeInTheDocument();
	});

	it("shows the key and the data loss warning", () => {
		renderWithKey();

		expect(screen.getByLabelText("Recovery key")).toHaveTextContent(TEST_RECOVERY_KEY_FORMATTED);
		expect(screen.getByText(/your documents cannot be recovered/)).toBeInTheDocument();
		expect(screen.queryByText(/no longer works/)).not.toBeInTheDocument();
	});

	it("says why a new key replaces the previous one in French too", () => {
		renderWithKey({ pendingRecoveryKey: { formatted: TEST_RECOVERY_KEY_FORMATTED, reason: "replacement" } }, "/fr");

		expect(screen.getByRole("heading", { name: "Votre clé de récupération" })).toBeInTheDocument();
		expect(screen.getByText(/Votre ancienne clé de récupération ne fonctionne plus/)).toBeInTheDocument();
	});

	it.each([
		["replacement", /Your previous recovery key no longer works/],
		["recovery", /The recovery key you used no longer works/],
	] as const)("says why a new key replaces the previous one (%s), with the same saved-key gate", (reason, notice) => {
		renderWithKey({ pendingRecoveryKey: { formatted: TEST_RECOVERY_KEY_FORMATTED, reason } });

		expect(screen.getByText(notice)).toBeInTheDocument();
		expect(screen.getByLabelText("Recovery key")).toHaveTextContent(TEST_RECOVERY_KEY_FORMATTED);
		expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
	});

	it("keeps Continue disabled until the user confirms they saved the key, then acknowledges it", async () => {
		const user = userEvent.setup();
		const auth = renderWithKey();
		const continueButton = screen.getByRole("button", { name: "Continue" });

		expect(continueButton).toBeDisabled();
		await user.keyboard("{Escape}");
		await user.click(document.querySelector(".modal-overlay")!);
		expect(auth.acknowledgeRecoveryKey).not.toHaveBeenCalled();

		await user.click(screen.getByLabelText("I have saved my recovery key"));
		expect(continueButton).toBeEnabled();
		await user.click(continueButton);

		expect(auth.acknowledgeRecoveryKey).toHaveBeenCalledTimes(1);
	});

	it("copies the key to the clipboard", async () => {
		const user = userEvent.setup();
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
		renderWithKey();

		await user.click(screen.getByRole("button", { name: "Copy" }));

		expect(writeText).toHaveBeenCalledWith(TEST_RECOVERY_KEY_FORMATTED);
		expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
	});

	it("downloads the key as a text file", async () => {
		const user = userEvent.setup();
		const createObjectURL = vi.fn((_blob: Blob) => "blob:recovery-key");
		const revokeObjectURL = vi.fn();
		// A subclass, so the stub (restored after the test) leaves the real URL untouched
		vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
		const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
			expect(this.download).toBe(RECOVERY_KEY_FILE_NAME);
			expect(this.href).toBe("blob:recovery-key");
		});
		renderWithKey();

		await user.click(screen.getByRole("button", { name: "Download (.txt)" }));

		expect(click).toHaveBeenCalledTimes(1);
		const file = createObjectURL.mock.calls[0][0];
		expect(file.type).toBe("text/plain;charset=utf-8");
		// jsdom's Blob has no text()
		const content = await new Promise<string>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result as string);
			reader.readAsText(file);
		});
		expect(content).toContain(TEST_RECOVERY_KEY_FORMATTED);
		expect(content).toContain("InterPrep recovery key");
		expect(revokeObjectURL).toHaveBeenCalledWith("blob:recovery-key");
	});
});
