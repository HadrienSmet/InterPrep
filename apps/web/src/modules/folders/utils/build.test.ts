// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FileAction } from "@repo/types";

import { importTestKey } from "@/test/crypto";
import { makeFileAction, makeNote } from "@/test/fixtures";
import {
    bytesToBase64,
    CIPHER_CONTEXTS,
    encoder,
    encryptActions,
    encryptField,
    encryptPdfFile,
    gzipBytes,
    restoreUnreadableField,
    UNREADABLE_FIELD_KEYS,
} from "@/utils";

import { FILES } from "@/modules/files";

import { buildFoldersStructure } from "./build";

vi.mock("@/modules/files", () => ({
    FILES: {
        getActions: vi.fn(),
        getAllApi: vi.fn(),
        getOneS3: vi.fn(),
    },
}));

type ApiFile = FILES.FileApiResponse;

const PREPARATION_ID = "prep-1";
/** Every file row is created with a client UUID: one stable id per test file name */
const fileIds = new Map<string, string>();
const fileIdOf = (name: string) => {
    if (!fileIds.has(name)) fileIds.set(name, crypto.randomUUID());

    return (fileIds.get(name)!);
};
/** File as the API returns it, with its name and path still in clear (`serveFiles` encrypts them) */
const makeApiFile = (name: string, filePath: string, overrides: Partial<ApiFile> = {}): ApiFile => ({
    filePath,
    id: fileIdOf(name),
    language: null,
    name,
    s3Key: `pdf/key-${name}`,
    ...overrides,
});
/** Name and path encrypted as the browser stores them: bound to the file id */
const encryptMetadata = async (key: CryptoKey, file: ApiFile): Promise<ApiFile> => ({
    ...file,
    filePath: await encryptField(key, file.filePath, CIPHER_CONTEXTS.filePath(file.id)),
    name: await encryptField(key, file.name, CIPHER_CONTEXTS.fileName(file.id)),
});

/** Prepares what S3 and the API would return for a file: bound PDF bytes and gzipped+base64 bound actions. */
const serveFile = async (key: CryptoKey, file: ApiFile, actions: Record<number, FileAction>) => {
    const encryptedPdf = await encryptPdfFile(new File([`%PDF ${file.name}`], file.name, { type: "application/pdf" }), key, file.id);
    const storedActions = bytesToBase64(await gzipBytes(encoder.encode(await encryptActions(key, actions, file.id))));

    return ({ encryptedPdf, storedActions });
};

const serveFiles = async (key: CryptoKey, entries: Array<[ApiFile, Record<number, FileAction>]>) => {
    const served = new Map<string, Awaited<ReturnType<typeof serveFile>>>();
    const listed: Array<ApiFile> = [];
    for (const [file, actions] of entries) {
        served.set(file.id, await serveFile(key, file, actions));
        listed.push(await encryptMetadata(key, file));
    }

    vi.mocked(FILES.getAllApi).mockResolvedValue({ success: true, data: listed });
    vi.mocked(FILES.getOneS3).mockImplementation(async (s3Key) => {
        const file = entries.find(([entry]) => entry.s3Key === s3Key)![0];
        return ({ success: true, data: served.get(file.id)!.encryptedPdf });
    });
    vi.mocked(FILES.getActions).mockImplementation(async (_preparationId, fileId) => (
        { success: true, data: { actions: served.get(fileId)!.storedActions, fileId } }
    ));

    return ({ listed, served });
};

describe("buildFoldersStructure", () => {
    beforeEach(() => {
        vi.mocked(FILES.getAllApi).mockReset();
        vi.mocked(FILES.getOneS3).mockReset();
        vi.mocked(FILES.getActions).mockReset();
    });

    it("rebuilds one tree per root folder from each file's filePath", async () => {
        const key = await importTestKey();
        await serveFiles(key, [
            [makeApiFile("speech.pdf", "/Root"), {}],
            [makeApiFile("glossary.pdf", "/Root/Annexes"), {}],
            [makeApiFile("agenda.pdf", "/Other"), {}],
        ]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        // Sorted by path client-side (the server can't sort encrypted paths), like the API used to return them
        expect(foldersStructures).toHaveLength(2);
        expect(foldersStructures[0]).toHaveProperty(["Other", "agenda.pdf"]);
        expect(Object.keys(foldersStructures[1].Root)).toEqual(["speech.pdf", "Annexes"]);
        expect(foldersStructures[1].Root).toHaveProperty(["Annexes", "glossary.pdf"]);
    });

    it("decrypts names and paths bound to their file", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("secret.pdf", "/Root/Confidentiel"), {}]]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersStructures).toHaveLength(1);
        expect(foldersStructures[0].Root).toHaveProperty(["Confidentiel", "secret.pdf", "s3Key"], "pdf/key-secret.pdf");
    });

    it("exposes each file with its id, name, language and S3 key, without downloading its content (A15)", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("speech.pdf", "/Root", { language: "fr" }), {}]]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersStructures[0].Root).toEqual({
            "speech.pdf": { id: fileIdOf("speech.pdf"), language: "fr", name: "speech.pdf", s3Key: "pdf/key-speech.pdf" },
        });
        expect(FILES.getOneS3).not.toHaveBeenCalled();
    });

    it("maps a missing language to undefined", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("speech.pdf", "/Root"), {}]]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersStructures[0].Root).toHaveProperty(["speech.pdf", "language"], undefined);
    });

    it("returns the decrypted actions indexed by file id", async () => {
        const key = await importTestKey();
        const actions = { 0: makeFileAction(), 3: makeFileAction({ generatedResources: [makeNote()] }) };
        await serveFiles(key, [[makeApiFile("speech.pdf", "/Root"), actions]]);

        const { foldersActions } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersActions).toEqual({ [fileIdOf("speech.pdf")]: actions });
        expect(FILES.getActions).toHaveBeenCalledWith(PREPARATION_ID, fileIdOf("speech.pdf"));
    });

    it("puts files without folder at the top level of the first tree", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("loose.pdf", ""), {}]]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(Object.keys(foldersStructures[0])).toEqual(["loose.pdf"]);
    });

    it.each([
        ["loose files first", ["", "/Root", ""]],
        ["a named root first", ["/Root", "", "/Root"]],
    ])("groups files without folder in their own first tree whatever the API order (%s)", async (_label, filePaths) => {
        const key = await importTestKey();
        const names = ["a.pdf", "b.pdf", "c.pdf"];
        await serveFiles(key, filePaths.map((filePath, index) => [makeApiFile(names[index], filePath), {}]));

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        const looseNames = names.filter((_name, index) => filePaths[index] === "");
        const rootNames = names.filter((_name, index) => filePaths[index] === "/Root");
        expect(foldersStructures).toHaveLength(2);
        expect(Object.keys(foldersStructures[0]).sort()).toEqual(looseNames);
        expect(Object.keys(foldersStructures[1])).toEqual(["Root"]);
        expect(Object.keys(foldersStructures[1].Root).sort()).toEqual(rootNames);
    });

    it("loads a file whose actions were never uploaded (empty actions) without annotations", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("speech.pdf", "/Root"), {}]]);
        vi.mocked(FILES.getActions).mockResolvedValue({ success: true, data: { actions: "", fileId: fileIdOf("speech.pdf") } });

        const { foldersActions, foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersActions).toEqual({ [fileIdOf("speech.pdf")]: {} });
        expect(foldersStructures[0].Root).toHaveProperty(["speech.pdf"]);
    });

    it("throws the API message when the file list cannot be fetched", async () => {
        vi.mocked(FILES.getAllApi).mockResolvedValue({ success: false, message: "Forbidden" });

        await expect(buildFoldersStructure(PREPARATION_ID, await importTestKey())).rejects.toThrow("Forbidden");
    });

    it("fails instead of returning garbage when the data was encrypted with another key", async () => {
        await serveFiles(await importTestKey(), [[makeApiFile("speech.pdf", "/Root"), {}]]);

        await expect(buildFoldersStructure(PREPARATION_ID, await importTestKey("11".repeat(32)))).rejects.toThrow();
    });

    describe("one undecryptable file name / path (A11)", () => {
        const UNREADABLE_ID = "3f0c8d2a-6b1e-4c7d-9a2f-1e5b7c123456";
        const givenOneFileWithUnreadableMetadata = async (key: CryptoKey) => {
            const otherKey = await importTestKey("11".repeat(32));
            const readable = makeApiFile("speech.pdf", "/Root");
            const unreadable = makeApiFile("secret.pdf", "/Root", { id: UNREADABLE_ID });
            const { listed } = await serveFiles(key, [[readable, {}], [unreadable, {}]]);
            vi.mocked(FILES.getAllApi).mockResolvedValue({ success: true, data: [listed[0], await encryptMetadata(otherKey, unreadable)] });
        };

        it("shows a placeholder for it and still loads the other files when a placeholder is given", async () => {
            const key = await importTestKey();
            await givenOneFileWithUnreadableMetadata(key);
            vi.spyOn(console, "error").mockImplementation(() => undefined);

            const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key, "Unreadable item");

            expect(foldersStructures).toHaveLength(2);
            const roots: Record<string, object> = Object.assign({}, ...foldersStructures);
            expect(Object.keys(roots.Root)).toEqual(["speech.pdf"]);
            expect(Object.keys(roots["Unreadable item"])).toEqual(["Unreadable item (123456)"]);
            expect(console.error).toHaveBeenCalled();
        });

        it("remembers the original name and path so a save sends them back instead of the placeholders (S8)", async () => {
            const key = await importTestKey();
            await givenOneFileWithUnreadableMetadata(key);
            vi.spyOn(console, "error").mockImplementation(() => undefined);
            const [, unreadable] = (await FILES.getAllApi(PREPARATION_ID) as { data: Array<ApiFile> }).data;

            await buildFoldersStructure(PREPARATION_ID, key, "Unreadable item");

            expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName(unreadable.id), "Unreadable item (123456)")).toBe(unreadable.name);
            expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.filePath(unreadable.id), "/Unreadable item")).toBe(unreadable.filePath);
            expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName(fileIdOf("speech.pdf")), "speech.pdf")).toBe("speech.pdf");
        });

        it("still fails without placeholder (strict mode)", async () => {
            const key = await importTestKey();
            await givenOneFileWithUnreadableMetadata(key);

            await expect(buildFoldersStructure(PREPARATION_ID, key)).rejects.toThrow();
        });
    });

    describe("values bound to their file (ciphertext binding)", () => {
        it("shows a placeholder for a name / path moved from another file of the same account", async () => {
            const key = await importTestKey();
            const { listed } = await serveFiles(key, [[makeApiFile("a.pdf", "/Root"), {}], [makeApiFile("b.pdf", "/Other"), {}]]);
            const [fileA, fileB] = listed;
            vi.mocked(FILES.getAllApi).mockResolvedValue({ success: true, data: [fileA, { ...fileB, filePath: fileA.filePath, name: fileA.name }] });
            vi.spyOn(console, "error").mockImplementation(() => undefined);

            const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key, "Unreadable item");

            const roots: Record<string, object> = Object.assign({}, ...foldersStructures);
            expect(Object.keys(roots.Root)).toEqual(["a.pdf"]);
            expect(Object.keys(roots["Unreadable item"])).toEqual([`Unreadable item (${fileB.id.slice(-6)})`]);
            await expect(buildFoldersStructure(PREPARATION_ID, key)).rejects.toThrow();
        });

        it("shows a placeholder for a plaintext or unbound (v1) name", async () => {
            const key = await importTestKey();
            const { listed } = await serveFiles(key, [[makeApiFile("a.pdf", ""), {}], [makeApiFile("b.pdf", ""), {}]]);
            vi.mocked(FILES.getAllApi).mockResolvedValue({
                success: true,
                data: [{ ...listed[0], name: "phishing.pdf" }, { ...listed[1], name: "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w" }],
            });
            vi.spyOn(console, "error").mockImplementation(() => undefined);

            const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key, "Unreadable item");

            expect(Object.keys(foldersStructures[0]).every(name => name.startsWith("Unreadable item ("))).toBe(true);
        });

        it("shows a placeholder instead of failing the list when the API returns a non-UUID file id", async () => {
            const key = await importTestKey();
            const { listed } = await serveFiles(key, [[makeApiFile("a.pdf", "/Root"), {}]]);
            const odd = { ...listed[0], id: "not-a-uuid-654321" };
            vi.mocked(FILES.getAllApi).mockResolvedValue({ success: true, data: [listed[0], odd] });
            vi.mocked(FILES.getActions).mockResolvedValue({ success: true, data: { actions: "", fileId: odd.id } });
            vi.spyOn(console, "error").mockImplementation(() => undefined);

            const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key, "Unreadable item");

            const roots: Record<string, object> = Object.assign({}, ...foldersStructures);
            expect(Object.keys(roots["Unreadable item"])).toEqual(["Unreadable item (654321)"]);
        });

        it("refuses the actions of file A served for file B", async () => {
            const key = await importTestKey();
            const { served } = await serveFiles(key, [[makeApiFile("a.pdf", "/Root"), { 0: makeFileAction() }], [makeApiFile("b.pdf", "/Root"), {}]]);
            const actionsOfA = served.get(fileIdOf("a.pdf"))!.storedActions;
            vi.mocked(FILES.getActions).mockImplementation(async (_preparationId, fileId) => ({ success: true, data: { actions: actionsOfA, fileId } }));

            await expect(buildFoldersStructure(PREPARATION_ID, key)).rejects.toThrow();
        });
    });
});
