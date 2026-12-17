import { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { importTestKey, OTHER_RAW_KEY_HEX } from "@/test/crypto";
import { AuthContextValue, makeAuthValue } from "@/test/render";
import { decryptField, encryptField, isEncryptedField, LOCAL_STORAGE } from "@/utils";

import { AuthContext } from "@/modules/auth/context/AuthContext";

import { create, getAll, update } from "../services";
import { fillTranslationsForAddedLanguages } from "../utils";
import { Workspace } from "../types";

import { useWorkspaces } from "./WorkspacesContext";
import { WorkspacesProvider } from "./WorkspacesProvider";

vi.mock("@/modules/router", () => ({ useLocaleNavigate: () => vi.fn() }));
vi.mock("../services", () => ({ create: vi.fn(), getAll: vi.fn(), remove: vi.fn(), update: vi.fn() }));
vi.mock("../utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../utils")>()),
	fillTranslationsForAddedLanguages: vi.fn(async () => 0),
}));

const ok = <T,>(data: T) => ({ success: true as const, data });
const makeWorkspace = (overrides: Partial<Workspace> = {}): Workspace => ({
	_count: { preparations: 0, vocabularyTerms: 0 },
	colorPanelId: null,
	id: "ws-1",
	languages: ["en", "fr"],
	name: "Legacy name",
	nativeLanguage: "fr",
	userId: "user-1",
	...overrides,
});

const renderWorkspaces = (initialAuth: AuthContextValue) => {
	let auth = initialAuth;
	const wrapper = ({ children }: { readonly children: ReactNode }) => (
		<AuthContext.Provider value={auth}>
			<WorkspacesProvider>{children}</WorkspacesProvider>
		</AuthContext.Provider>
	);
	const hook = renderHook(() => useWorkspaces(), { wrapper });

	return ({
		...hook,
		setAuth: (next: AuthContextValue) => {
			auth = next;
			hook.rerender();
		},
	});
};

describe("WorkspacesProvider (encrypted names, A11)", () => {
	let key: CryptoKey;

	beforeEach(async () => {
		key = await importTestKey();
		vi.mocked(create).mockReset();
		vi.mocked(getAll).mockReset();
		vi.mocked(update).mockReset();
	});

	it("hides encrypted names while locked, shows legacy names, and decrypts once unlocked", async () => {
		const encryptedName = await encryptField(key, "Interprètes UE");
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace(), makeWorkspace({ id: "ws-2", name: encryptedName })]));

		const { result, setAuth } = renderWorkspaces(makeAuthValue({ isLocked: true, userKey: null }));

		await waitFor(() => expect(Object.keys(result.current.workspaces)).toHaveLength(2));
		expect(result.current.workspaces["ws-1"].name).toBe("Legacy name");
		expect(result.current.workspaces["ws-2"].name).toBe("");

		setAuth(makeAuthValue({ userKey: key }));

		await waitFor(() => expect(result.current.workspaces["ws-2"].name).toBe("Interprètes UE"));
		expect(result.current.workspaces["ws-1"].name).toBe("Legacy name");
	});

	it("creates a workspace with an encrypted name and exposes it in clear", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([]));
		vi.mocked(create).mockImplementation(async (params) => ok(makeWorkspace({ id: "ws-new", name: params.name })));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

		let created: Workspace | undefined;
		await act(async () => {
			created = await result.current.addNewWorkspace({ languages: ["en"], name: "Default", nativeLanguage: "en" });
		});

		const [sent] = vi.mocked(create).mock.calls[0];
		expect(isEncryptedField(sent.name)).toBe(true);
		expect(await decryptField(key, sent.name)).toBe("Default");
		expect(created?.name).toBe("Default");
		expect(result.current.workspaces["ws-new"].name).toBe("Default");
	});

	it("does not create anything while the session is locked (never writes a name in clear)", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([]));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: null }));

		await act(async () => {
			await expect(result.current.addNewWorkspace({ languages: [], name: "Default", nativeLanguage: "" })).resolves.toBeUndefined();
		});
		expect(create).not.toHaveBeenCalled();
	});

	it("sends an updated name encrypted and keeps showing it in clear", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace()]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces["ws-1"]).toBeDefined());

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces["ws-1"], name: "Renamed" }, id: "ws-1" });
		});

		const [{ body }] = vi.mocked(update).mock.calls[0];
		expect(isEncryptedField(body.name)).toBe(true);
		expect(await decryptField(key, body.name!)).toBe("Renamed");
		expect(body.languages).toEqual(["en", "fr"]);
		expect(result.current.workspaces["ws-1"].name).toBe("Renamed");
	});

	it("shows a placeholder for an undecryptable name and never saves it in place of the real one (S8)", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const foreignName = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "Secret");
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ name: foreignName })]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces["ws-1"]?.name).toBeTruthy());
		const shown = result.current.workspaces["ws-1"].name;

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces["ws-1"], languages: ["en"] }, id: "ws-1" });
		});
		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces["ws-1"], name: "Typed" }, id: "ws-1" });
		});

		// The placeholder (its language depends on the i18n state of the run), never the envelope
		expect(shown).not.toBe(foreignName);
		expect(vi.mocked(update).mock.calls[0][0].body.name).toBe(foreignName);
		expect(await decryptField(key, vi.mocked(update).mock.calls[1][0].body.name!)).toBe("Typed");
	});

	it("never sends the read-only counters and translates the vocabulary into the added languages", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace()]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces["ws-1"]).toBeDefined());

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces["ws-1"], languages: ["en", "fr", "de"] }, id: "ws-1" });
		});

		expect(vi.mocked(update).mock.calls[0][0].body).not.toHaveProperty("_count");
		expect(fillTranslationsForAddedLanguages).toHaveBeenCalledWith({ addedLanguages: ["de"], userKey: key, workspaceId: "ws-1" });
	});

	it("doesn't translate anything when no language is added", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace()]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces["ws-1"]).toBeDefined());

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces["ws-1"], languages: ["en"] }, id: "ws-1" });
		});

		expect(fillTranslationsForAddedLanguages).not.toHaveBeenCalled();
	});

	describe("readiness (B24)", () => {
		it("is never ready without the default workspace when no workspace id is remembered", async () => {
			vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace(), makeWorkspace({ id: "ws-2" })]));
			const renders: Array<{ readonly current: string | undefined; readonly isReady: boolean; }> = [];

			const { result } = renderHook(() => {
				const value = useWorkspaces();
				renders.push({ current: value.currentWorkspace?.id, isReady: value.isReady });

				return (value);
			}, {
				wrapper: ({ children }) => (
					<AuthContext.Provider value={makeAuthValue({ userKey: key })}>
						<WorkspacesProvider>{children}</WorkspacesProvider>
					</AuthContext.Provider>
				),
			});

			await waitFor(() => expect(result.current.isReady).toBe(true));
			expect(renders.filter(render => render.isReady).every(render => render.current === "ws-1")).toBe(true);
			expect(localStorage.getItem(LOCAL_STORAGE.workspace)).toBe("ws-1");
		});

		it("falls back to the first workspace when the remembered id does not exist anymore", async () => {
			localStorage.setItem(LOCAL_STORAGE.workspace, "deleted-workspace");
			vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ id: "ws-2" })]));

			const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

			await waitFor(() => expect(result.current.isReady).toBe(true));
			expect(result.current.currentWorkspace?.id).toBe("ws-2");
		});

		it("uses the remembered workspace when it exists", async () => {
			localStorage.setItem(LOCAL_STORAGE.workspace, "ws-2");
			vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace(), makeWorkspace({ id: "ws-2" })]));

			const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

			await waitFor(() => expect(result.current.isReady).toBe(true));
			expect(result.current.currentWorkspace?.id).toBe("ws-2");
		});

		it("is ready without current workspace when the user has none (workspace creator)", async () => {
			vi.mocked(getAll).mockResolvedValue(ok([]));

			const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

			await waitFor(() => expect(result.current.isReady).toBe(true));
			expect(result.current.currentWorkspace).toBeNull();
		});
	});
});
