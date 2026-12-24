import { ReactNode } from "react";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/contexts";
import { importTestKey, TEST_OTHER_ROW_ID, TEST_ROW_ID } from "@/test/crypto";
import { AuthContextValue, makeAuthValue } from "@/test/render";
import { CIPHER_CONTEXTS, decryptField, encryptField, isEncryptedField, LOCAL_STORAGE } from "@/utils";

import { AuthContext } from "@/modules/auth/context/AuthContext";

import { create, getAll, remove, update } from "../services";
import { fillTranslationsForAddedLanguages } from "../utils";
import { Workspace } from "../types";

import { useWorkspaces } from "./WorkspacesContext";
import { WorkspacesProvider } from "./WorkspacesProvider";

/** Former unbound envelope ("Leonor" without AAD): only used as an unreadable input */
const LEONOR_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";

vi.mock("react-i18next", async (importOriginal) => ({
	...(await importOriginal<typeof import("react-i18next")>()),
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/modules/router", () => ({ useLocaleNavigate: () => vi.fn() }));
vi.mock("../services", () => ({ create: vi.fn(), getAll: vi.fn(), remove: vi.fn(), update: vi.fn() }));
vi.mock("../utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../utils")>()),
	fillTranslationsForAddedLanguages: vi.fn(async () => 0),
}));

const PLACEHOLDER = "commons.unreadableItem";
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const ok = <T,>(data: T) => ({ success: true as const, data });
const makeWorkspace = (overrides: Partial<Workspace> = {}): Workspace => ({
	_count: { preparations: 0, vocabularyTerms: 0 },
	colorPanelId: null,
	id: TEST_ROW_ID,
	languages: ["en", "fr"],
	name: "",
	nativeLanguage: "fr",
	userId: "user-1",
	...overrides,
});

const renderWorkspaces = (initialAuth: AuthContextValue) => {
	let auth = initialAuth;
	const wrapper = ({ children }: { readonly children: ReactNode }) => (
		<ToastProvider>
			<AuthContext.Provider value={auth}>
				<WorkspacesProvider>{children}</WorkspacesProvider>
			</AuthContext.Provider>
		</ToastProvider>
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

describe("WorkspacesProvider (names bound to their workspace)", () => {
	let key: CryptoKey;
	const encryptName = (name: string, workspaceId: string = TEST_ROW_ID) => encryptField(key, name, CIPHER_CONTEXTS.workspaceName(workspaceId));

	beforeEach(async () => {
		key = await importTestKey();
		vi.mocked(create).mockReset();
		vi.mocked(getAll).mockReset();
		vi.mocked(remove).mockReset();
		vi.mocked(update).mockReset();
	});

	it("hides names while locked and decrypts them with their workspace context once unlocked", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ name: await encryptName("Interprètes UE") })]));

		const { result, setAuth } = renderWorkspaces(makeAuthValue({ isLocked: true, userKey: null }));

		await waitFor(() => expect(Object.keys(result.current.workspaces)).toHaveLength(1));
		expect(result.current.workspaces[TEST_ROW_ID].name).toBe("");

		setAuth(makeAuthValue({ userKey: key }));

		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID].name).toBe("Interprètes UE"));
	});

	it("never displays a plaintext or v1 name once unlocked: placeholder instead", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.mocked(getAll).mockResolvedValue(ok([
			makeWorkspace({ name: "Injected name" }),
			makeWorkspace({ id: TEST_OTHER_ROW_ID, name: LEONOR_FIELD_ENVELOPE }),
		]));

		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]?.name).toBe(PLACEHOLDER));
		await waitFor(() => expect(result.current.workspaces[TEST_OTHER_ROW_ID]?.name).toBe(PLACEHOLDER));
	});

	it("shows a placeholder for a name moved from another workspace (never the cached plaintext)", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const name = await encryptName("Secret", TEST_ROW_ID);
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ name }), makeWorkspace({ id: TEST_OTHER_ROW_ID, name })]));

		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]?.name).toBe("Secret"));
		await waitFor(() => expect(result.current.workspaces[TEST_OTHER_ROW_ID]?.name).toBe(PLACEHOLDER));
	});

	it("gives a placeholder for a non-UUID id returned by the API without breaking the list", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.mocked(getAll).mockResolvedValue(ok([
			makeWorkspace({ id: "not-a-uuid", name: await encryptName("Other") }),
			makeWorkspace({ name: await encryptName("Readable") }),
		]));

		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]?.name).toBe("Readable"));
		expect(result.current.workspaces["not-a-uuid"].name).toBe(PLACEHOLDER);
	});

	it("creates a workspace with a client UUID v4 id and a name bound to it", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([]));
		vi.mocked(create).mockImplementation(async (params) => ok(makeWorkspace({ id: params.id, name: params.name })));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));

		let created: Workspace | undefined;
		await act(async () => {
			created = await result.current.addNewWorkspace({ languages: ["en"], name: "Default", nativeLanguage: "en" });
		});

		const [sent] = vi.mocked(create).mock.calls[0];
		expect(sent.id).toMatch(UUID_V4_PATTERN);
		expect(isEncryptedField(sent.name)).toBe(true);
		expect(await decryptField(key, sent.name, CIPHER_CONTEXTS.workspaceName(sent.id))).toBe("Default");
		await expect(decryptField(key, sent.name, CIPHER_CONTEXTS.workspaceName(TEST_OTHER_ROW_ID))).rejects.toThrow();
		expect(created?.name).toBe("Default");
		expect(result.current.workspaces[sent.id].name).toBe("Default");
	});

	it("does not create anything while the session is locked (never writes a name in clear)", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([]));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: null }));

		await act(async () => {
			await expect(result.current.addNewWorkspace({ languages: [], name: "Default", nativeLanguage: "" })).resolves.toBeUndefined();
		});
		expect(create).not.toHaveBeenCalled();
	});

	it("sends an updated name bound to its workspace and keeps showing it in clear", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ name: await encryptName("Before") })]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]?.name).toBe("Before"));

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], name: "Renamed" }, id: TEST_ROW_ID });
		});

		const [{ body }] = vi.mocked(update).mock.calls[0];
		expect(isEncryptedField(body.name)).toBe(true);
		expect(await decryptField(key, body.name!, CIPHER_CONTEXTS.workspaceName(TEST_ROW_ID))).toBe("Renamed");
		expect(body.languages).toEqual(["en", "fr"]);
		expect(result.current.workspaces[TEST_ROW_ID].name).toBe("Renamed");
	});

	it.each([
		["a plaintext value", "Injected phishing name"],
		["a v1 envelope", LEONOR_FIELD_ENVELOPE],
	])("sends an unreadable name (%s) back as received, never re-encrypted, and encrypts a typed one (S8)", async (_label, rawName) => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ name: rawName })]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]?.name).toBe(PLACEHOLDER));

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], languages: ["en"] }, id: TEST_ROW_ID });
		});
		expect(result.current.workspaces[TEST_ROW_ID].name).toBe(PLACEHOLDER);
		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], name: "Typed" }, id: TEST_ROW_ID });
		});

		expect(vi.mocked(update).mock.calls[0][0].body.name).toBe(rawName);
		const typedName = vi.mocked(update).mock.calls[1][0].body.name!;
		expect(isEncryptedField(typedName)).toBe(true);
		expect(await decryptField(key, typedName, CIPHER_CONTEXTS.workspaceName(TEST_ROW_ID))).toBe("Typed");
	});

	it("never sends the read-only counters and translates the vocabulary into the added languages", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace()]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]).toBeDefined());

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], languages: ["en", "fr", "de"] }, id: TEST_ROW_ID });
		});

		expect(vi.mocked(update).mock.calls[0][0].body).not.toHaveProperty("_count");
		expect(fillTranslationsForAddedLanguages).toHaveBeenCalledWith({ addedLanguages: ["de"], userKey: key, workspaceId: TEST_ROW_ID });
	});

	it("doesn't translate anything when no language is added", async () => {
		vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace()]));
		vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
		const { result } = renderWorkspaces(makeAuthValue({ userKey: key }));
		await waitFor(() => expect(result.current.workspaces[TEST_ROW_ID]).toBeDefined());

		await act(async () => {
			await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], languages: ["en"] }, id: TEST_ROW_ID });
		});

		expect(fillTranslationsForAddedLanguages).not.toHaveBeenCalled();
	});

	describe("failures (the caller stops its loader, the user sees an alert)", () => {
		const refused = { success: false as const, message: "Internal server error" };
		const unreachable = new TypeError("Failed to fetch");

		const renderLoaded = async () => {
			vi.mocked(getAll).mockResolvedValue(ok([makeWorkspace({ name: await encryptName("Kept") })]));
			const rendered = renderWorkspaces(makeAuthValue({ userKey: key }));
			await waitFor(() => expect(rendered.result.current.workspaces[TEST_ROW_ID]?.name).toBe("Kept"));

			return (rendered);
		};

		beforeEach(() => {
			vi.spyOn(console, "error").mockImplementation(() => undefined);
		});

		it.each([
			["refused by the server", () => vi.mocked(update).mockResolvedValue(refused)],
			["server unreachable", () => vi.mocked(update).mockRejectedValue(unreachable)],
		])("updateWorkspace resolves to false, keeps the workspace and shows an alert (%s)", async (_label, mockFailure) => {
			mockFailure();
			const { result } = await renderLoaded();

			let isUpdated: boolean | undefined;
			await act(async () => {
				isUpdated = await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], name: "Renamed" }, id: TEST_ROW_ID });
			});

			expect(isUpdated).toBe(false);
			expect(result.current.workspaces[TEST_ROW_ID].name).toBe("Kept");
			expect(await screen.findByRole("alert")).toHaveTextContent("workspaces.errors.update");
		});

		it("updateWorkspace resolves to true without alert when it succeeds", async () => {
			vi.mocked(update).mockResolvedValue(ok(makeWorkspace()));
			const { result } = await renderLoaded();

			let isUpdated: boolean | undefined;
			await act(async () => {
				isUpdated = await result.current.updateWorkspace({ body: { ...result.current.workspaces[TEST_ROW_ID], name: "Renamed" }, id: TEST_ROW_ID });
			});

			expect(isUpdated).toBe(true);
			expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		});

		it.each([
			["refused by the server", () => vi.mocked(remove).mockResolvedValue(refused)],
			["server unreachable", () => vi.mocked(remove).mockRejectedValue(unreachable)],
		])("removeWorkspace resolves to false, keeps the workspace and shows an alert (%s)", async (_label, mockFailure) => {
			mockFailure();
			const { result } = await renderLoaded();

			let isRemoved: boolean | undefined;
			await act(async () => {
				isRemoved = await result.current.removeWorkspace(TEST_ROW_ID);
			});

			expect(isRemoved).toBe(false);
			expect(result.current.workspaces[TEST_ROW_ID]).toBeDefined();
			expect(await screen.findByRole("alert")).toHaveTextContent("workspaces.errors.remove");
		});

		it("removeWorkspace resolves to true and drops the workspace when it succeeds", async () => {
			vi.mocked(remove).mockResolvedValue(ok(makeWorkspace()));
			const { result } = await renderLoaded();

			let isRemoved: boolean | undefined;
			await act(async () => {
				isRemoved = await result.current.removeWorkspace(TEST_ROW_ID);
			});

			expect(isRemoved).toBe(true);
			expect(result.current.workspaces[TEST_ROW_ID]).toBeUndefined();
			expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		});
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
					<ToastProvider>
						<AuthContext.Provider value={makeAuthValue({ userKey: key })}>
							<WorkspacesProvider>{children}</WorkspacesProvider>
						</AuthContext.Provider>
					</ToastProvider>
				),
			});

			await waitFor(() => expect(result.current.isReady).toBe(true));
			expect(renders.filter(render => render.isReady).every(render => render.current === TEST_ROW_ID)).toBe(true);
			expect(localStorage.getItem(LOCAL_STORAGE.workspace)).toBe(TEST_ROW_ID);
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
