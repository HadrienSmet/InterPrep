import { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { importTestKey, TEST_OTHER_ROW_ID } from "@/test/crypto";
import { CIPHER_CONTEXTS, decryptField, isEncryptedFieldV2 } from "@/utils";

import { create } from "../../services";

import { usePreparation } from "./PreparationContext";
import { PreparationProvider } from "./PreparationProvider";

const WORKSPACE_ID = "3f0c8d2a-6b1e-4c7d-9a2f-1e5b7c9d0a4b";
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const mocks = vi.hoisted(() => ({ userKey: null as CryptoKey | null }));

vi.mock("react-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("react-router")>()),
	useLocation: () => ({ search: "?v=1" }),
}));
vi.mock("@/modules/auth", () => ({ useAuth: () => ({ userKey: mocks.userKey }) }));
vi.mock("@/modules/files", () => ({ FILES: { deleteApi: vi.fn() } }));
vi.mock("@/modules/folders", () => ({
	useFoldersActions: () => ({ foldersActions: {}, setFoldersActions: vi.fn() }),
	useFoldersManager: () => ({ foldersStructure: [], setFoldersStructure: vi.fn() }),
}));
vi.mock("@/modules/router", () => ({ useLocaleNavigate: () => vi.fn() }));
vi.mock("@/modules/vocabulary", () => ({ useVocabulary: () => ({ groupedVocabulary: [], mapTerms: vi.fn() }) }));
vi.mock("@/modules/workspace", () => ({ useWorkspaces: () => ({ currentWorkspace: { id: WORKSPACE_ID } }) }));
vi.mock("../preparations", () => ({
	usePreparations: () => ({
		addPreparation: vi.fn(),
		patchPreparation: vi.fn(),
		selectedPreparation: undefined,
		selectedPreparationLiveState: undefined,
		selectedPreparationLoadKey: undefined,
	}),
}));
vi.mock("../../services", () => ({ create: vi.fn(), remove: vi.fn() }));
vi.mock("../../utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../utils")>()),
	fetchSavedVocabulary: vi.fn(async () => null),
	uploadPreparation: vi.fn(async () => undefined),
}));

const wrapper = ({ children }: { readonly children: ReactNode }) => (
	<PreparationProvider isNew>{children}</PreparationProvider>
);

describe("PreparationProvider.createPreparation (client id, bound title)", () => {
	let key: CryptoKey;

	beforeEach(async () => {
		key = await importTestKey();
		mocks.userKey = key;
		vi.mocked(create).mockReset();
		vi.mocked(create).mockImplementation(async ({ body }) => ({ data: body, success: true as const }));
	});

	it("creates the preparation with a client UUID v4 id and a title bound to it", async () => {
		const { result } = renderHook(() => usePreparation(), { wrapper });

		await act(async () => {
			await result.current.createPreparation({ folders: [], foldersActions: {}, title: "Sommet UE", vocabularyTerms: [] });
		});

		expect(result.current.saveError).toBeNull();
		const [{ body, workspaceId }] = vi.mocked(create).mock.calls[0];
		expect(workspaceId).toBe(WORKSPACE_ID);
		expect(body.id).toMatch(UUID_V4_PATTERN);
		expect(isEncryptedFieldV2(body.title)).toBe(true);
		expect(await decryptField(key, body.title, CIPHER_CONTEXTS.preparationTitle(body.id))).toBe("Sommet UE");
		await expect(decryptField(key, body.title, CIPHER_CONTEXTS.preparationTitle(TEST_OTHER_ROW_ID))).rejects.toThrow();
		await expect(decryptField(key, body.title, CIPHER_CONTEXTS.workspaceName(body.id))).rejects.toThrow();
	});

	it("creates nothing without the key (locked session)", async () => {
		mocks.userKey = null;
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const { result } = renderHook(() => usePreparation(), { wrapper });

		await act(async () => {
			await result.current.createPreparation({ folders: [], foldersActions: {}, title: "Sommet UE", vocabularyTerms: [] });
		});

		expect(create).not.toHaveBeenCalled();
		expect(result.current.saveError).not.toBeNull();
	});
});
