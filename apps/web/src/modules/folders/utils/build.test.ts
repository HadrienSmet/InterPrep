// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FileAction } from "@repo/types";

import { importTestKey } from "@/test/crypto";
import { makeFileAction, makeNote } from "@/test/fixtures";
import {
    bytesToBase64,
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
const makeApiFile = (name: string, filePath: string, overrides: Partial<ApiFile> = {}): ApiFile => ({
    filePath,
    id: `id-${name}`,
    language: null,
    name,
    s3Key: `pdf/key-${name}`,
    ...overrides,
});

/** Prepares what S3 and the API would return for a file: encrypted PDF bytes and gzipped+base64 encrypted actions. */
const serveFile = async (key: CryptoKey, file: ApiFile, actions: Record<number, FileAction>) => {
    const encryptedPdf = await encryptPdfFile(new File([`%PDF ${file.name}`], file.name, { type: "application/pdf" }), key);
    const storedActions = bytesToBase64(await gzipBytes(encoder.encode(await encryptActions(key, actions))));

    return ({ encryptedPdf, storedActions });
};

const serveFiles = async (key: CryptoKey, entries: Array<[ApiFile, Record<number, FileAction>]>) => {
    const served = new Map<string, Awaited<ReturnType<typeof serveFile>>>();
    for (const [file, actions] of entries) {
        served.set(file.id, await serveFile(key, file, actions));
    }

    vi.mocked(FILES.getAllApi).mockResolvedValue({ success: true, data: entries.map(([file]) => file) });
    vi.mocked(FILES.getOneS3).mockImplementation(async (s3Key) => {
        const file = entries.find(([entry]) => entry.s3Key === s3Key)![0];
        return ({ success: true, data: served.get(file.id)!.encryptedPdf });
    });
    vi.mocked(FILES.getActions).mockImplementation(async (_preparationId, fileId) => (
        { success: true, data: { actions: served.get(fileId)!.storedActions, fileId } }
    ));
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

    it("decrypts encrypted names and paths, and still reads legacy plaintext ones (A11)", async () => {
        const key = await importTestKey();
        await serveFiles(key, [
            [makeApiFile("legacy.pdf", "/Root"), {}],
            [makeApiFile("x", "x", { id: "id-secret", name: await encryptField(key, "secret.pdf"), filePath: await encryptField(key, "/Root/Confidentiel") }), {}],
        ]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersStructures).toHaveLength(1);
        expect(foldersStructures[0].Root).toHaveProperty(["legacy.pdf"]);
        expect(foldersStructures[0].Root).toHaveProperty(["Confidentiel", "secret.pdf"]);
        expect(FILES.getOneS3).toHaveBeenCalledWith("pdf/key-x", "secret.pdf");
    });

    it("decrypts each PDF and exposes it with its id, name and language", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("speech.pdf", "/Root", { language: "fr" }), {}]]);

        const { foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);
        const entry = (foldersStructures[0].Root as Record<string, { file: File }>)["speech.pdf"];

        expect(entry).toMatchObject({ id: "id-speech.pdf", language: "fr", name: "speech.pdf" });
        expect(entry.file.type).toBe("application/pdf");
        expect(await entry.file.text()).toBe("%PDF speech.pdf");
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

        expect(foldersActions).toEqual({ "id-speech.pdf": actions });
        expect(FILES.getActions).toHaveBeenCalledWith(PREPARATION_ID, "id-speech.pdf");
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
        vi.mocked(FILES.getActions).mockResolvedValue({ success: true, data: { actions: "", fileId: "id-speech.pdf" } });

        const { foldersActions, foldersStructures } = await buildFoldersStructure(PREPARATION_ID, key);

        expect(foldersActions).toEqual({ "id-speech.pdf": {} });
        expect(foldersStructures[0].Root).toHaveProperty(["speech.pdf"]);
    });

    it("throws the API message when the file list cannot be fetched", async () => {
        vi.mocked(FILES.getAllApi).mockResolvedValue({ success: false, message: "Forbidden" });

        await expect(buildFoldersStructure(PREPARATION_ID, await importTestKey())).rejects.toThrow("Forbidden");
    });

    it("throws when a PDF cannot be downloaded from S3", async () => {
        const key = await importTestKey();
        await serveFiles(key, [[makeApiFile("speech.pdf", "/Root"), {}]]);
        vi.mocked(FILES.getOneS3).mockResolvedValue({ success: false, message: "AccessDenied" });

        await expect(buildFoldersStructure(PREPARATION_ID, key)).rejects.toThrow("AccessDenied");
    });

    it("fails instead of returning garbage when the data was encrypted with another key", async () => {
        await serveFiles(await importTestKey(), [[makeApiFile("speech.pdf", "/Root"), {}]]);

        await expect(buildFoldersStructure(PREPARATION_ID, await importTestKey("11".repeat(32)))).rejects.toThrow();
    });

    describe("one undecryptable file name / path (A11)", () => {
        const givenOneFileWithUnreadableMetadata = async (key: CryptoKey) => {
            const otherKey = await importTestKey("11".repeat(32));
            const readable = makeApiFile("speech.pdf", "/Root");
            const unreadable = makeApiFile("secret.pdf", "/Root", {
                filePath: await encryptField(otherKey, "/Hidden"),
                id: "file-unreadable-123456",
                name: await encryptField(otherKey, "secret.pdf"),
            });
            await serveFiles(key, [[readable, {}], [{ ...unreadable, name: "secret.pdf" }, {}]]);
            vi.mocked(FILES.getAllApi).mockResolvedValue({ success: true, data: [readable, unreadable] });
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
            expect(restoreUnreadableField(UNREADABLE_FIELD_KEYS.fileName("id-speech.pdf"), "speech.pdf")).toBe("speech.pdf");
        });

        it("still fails without placeholder (strict mode)", async () => {
            const key = await importTestKey();
            await givenOneFileWithUnreadableMetadata(key);

            await expect(buildFoldersStructure(PREPARATION_ID, key)).rejects.toThrow();
        });
    });
});
