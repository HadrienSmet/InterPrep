import { describe, expect, it } from "vitest";

import { FolderStructure } from "@repo/types";

import { makePdfMetadata } from "@/test/fixtures";

import {
    assignLanguageToFiles,
    createFolder,
    deleteFolder,
    moveFileToDirectory,
    moveFolder,
    removeFile,
    renameFile,
    renameFolder,
    replaceFile,
} from "./foldersTree";

const speech = makePdfMetadata("speech.pdf");
const glossary = makePdfMetadata("glossary.pdf");
const agenda = makePdfMetadata("agenda.pdf");

const makeTrees = (): Array<FolderStructure> => [
    { Root: { "speech.pdf": speech, Annexes: { "glossary.pdf": glossary } } },
    { Other: { "agenda.pdf": agenda } },
];
/** Deep snapshot of the shape (files replaced by their name) to check inputs are never mutated. */
const shapeOf = (structures: Array<FolderStructure>): unknown => JSON.parse(JSON.stringify(structures, (_key, value: unknown) => (
    value && typeof value === "object" && "file" in value && "name" in value ? `file:${String(value.name)}` : value
))) as unknown;

/** Runs an operation twice on the same input, like a StrictMode state updater, and checks the input is untouched. */
const runLikeStrictMode = (operation: (state: Array<FolderStructure>) => Array<FolderStructure>) => {
    const input = makeTrees();
    const before = shapeOf(input);

    const first = operation(input);
    const second = operation(input);

    expect(shapeOf(input)).toEqual(before);
    expect(shapeOf(second)).toEqual(shapeOf(first));

    return (first);
};

describe("foldersTree", () => {
    describe("files", () => {
        it("moves a file (by id) into another (possibly new) folder", () => {
            const result = runLikeStrictMode((state) => moveFileToDirectory(state, speech.id, "/Root/Annexes/Old"));

            expect(result[0]).toEqual({ Root: { Annexes: { "glossary.pdf": glossary, Old: { "speech.pdf": speech } } } });
            expect(result[1]).toEqual({ Other: { "agenda.pdf": agenda } });
        });

        it("moves a file into a folder of another root without leaving a copy in its source root", () => {
            const result = runLikeStrictMode((state) => moveFileToDirectory(state, speech.id, "/Other"));

            expect(result[0]).toEqual({ Root: { Annexes: { "glossary.pdf": glossary } } });
            expect(result[1]).toEqual({ Other: { "agenda.pdf": agenda, "speech.pdf": speech } });
        });

        it("moves only the file with the given id when two files share a name (B19)", () => {
            const homonym = makePdfMetadata("speech.pdf", { id: "other-speech" });
            const trees: Array<FolderStructure> = [{ Root: { "speech.pdf": speech, Annexes: { "speech.pdf": homonym } } }];

            const result = moveFileToDirectory(trees, homonym.id, "/Root/Archive");

            expect(result[0]).toEqual({ Root: { "speech.pdf": speech, Annexes: {}, Archive: { "speech.pdf": homonym } } });
        });

        it("removes a file by reference", () => {
            const result = runLikeStrictMode((state) => removeFile(state, glossary));

            expect(result[0]).toEqual({ Root: { "speech.pdf": speech, Annexes: {} } });
        });

        it("renames a file, its key and its File", () => {
            const result = runLikeStrictMode((state) => renameFile(state, speech, "keynote.pdf"));
            const renamed = (result[0].Root as FolderStructure)["keynote.pdf"] as typeof speech;

            expect(Object.keys(result[0].Root)).toEqual(["keynote.pdf", "Annexes"]);
            expect(renamed).toMatchObject({ id: speech.id, name: "keynote.pdf" });
            expect(renamed.file?.name).toBe("keynote.pdf");
        });

        it("replaces only the file with the same id, not its homonyms (B19)", () => {
            const homonym = makePdfMetadata("glossary.pdf", { id: "other-glossary" });
            const trees: Array<FolderStructure> = [{ Root: { "glossary.pdf": homonym, Annexes: { "glossary.pdf": glossary } } }];

            const result = replaceFile(trees, { ...glossary, language: "fr" });

            expect(((result[0].Root as FolderStructure)["glossary.pdf"] as typeof glossary).language).toBeUndefined();
            expect((((result[0].Root as FolderStructure).Annexes as FolderStructure)["glossary.pdf"] as typeof glossary).language).toBe("fr");
        });

        it("replaces a file by id with the updated one", () => {
            const updated = { ...glossary, language: "fr" };

            const result = runLikeStrictMode((state) => replaceFile(state, updated));
            const replaced = ((result[0].Root as FolderStructure).Annexes as FolderStructure)["glossary.pdf"] as typeof glossary;

            expect(replaced.language).toBe("fr");
            expect(replaced.file).not.toBe(glossary.file);
        });

        it("assigns a language to the files at the given paths only", () => {
            const result = runLikeStrictMode((state) => assignLanguageToFiles(state, ["/Root/Annexes/glossary.pdf", "/Other/agenda.pdf"], "de"));

            expect(((result[0].Root as FolderStructure)["speech.pdf"] as typeof speech).language).toBeUndefined();
            expect((((result[0].Root as FolderStructure).Annexes as FolderStructure)["glossary.pdf"] as typeof glossary).language).toBe("de");
            expect(((result[1].Other as FolderStructure)["agenda.pdf"] as typeof agenda).language).toBe("de");
        });
    });

    describe("folders", () => {
        it("moves a nested folder inside its root, even when the updater runs twice", () => {
            const result = runLikeStrictMode((state) => moveFolder(state, "/Root/Annexes", "/Root/Archive"));

            expect(result[0]).toEqual({ Root: { "speech.pdf": speech, Archive: { Annexes: { "glossary.pdf": glossary } } } });
            expect(result[1]).toEqual({ Other: { "agenda.pdf": agenda } });
        });

        // B23 (fixed): the folder used to be re-inserted in its source root, duplicating the destination root there.
        it("moves a folder into another root without duplicating it in the source root", () => {
            const result = runLikeStrictMode((state) => moveFolder(state, "/Root/Annexes", "/Other"));

            expect(result[0]).toEqual({ Root: { "speech.pdf": speech } });
            expect(result[1]).toEqual({ Other: { "agenda.pdf": agenda, Annexes: { "glossary.pdf": glossary } } });
        });

        it("only extracts the folder at the exact source path (not a homonym in another root)", () => {
            const trees: Array<FolderStructure> = [
                { Root: { Annexes: { "glossary.pdf": glossary } } },
                { Other: { Annexes: { "agenda.pdf": agenda } } },
            ];

            const result = moveFolder(trees, "/Other/Annexes", "/Root/Archive");

            expect(result[0]).toEqual({ Root: { Annexes: { "glossary.pdf": glossary }, Archive: { Annexes: { "agenda.pdf": agenda } } } });
            expect(result[1]).toEqual({ Other: {} });
        });

        it("leaves the structures unchanged when the destination path goes through a file", () => {
            const trees = makeTrees();

            expect(moveFolder(trees, "/Root/Annexes", "/Other/agenda.pdf")).toBe(trees);
        });

        it("creates an empty folder without mutating the previous state", () => {
            const result = runLikeStrictMode((state) => createFolder(state, "New", "/Root/Annexes"));

            expect(result[0]).toEqual({ Root: { "speech.pdf": speech, Annexes: { "glossary.pdf": glossary, New: {} } } });
        });

        it("does not turn a file into a folder when the target path points to a file", () => {
            const result = runLikeStrictMode((state) => createFolder(state, "New", "/Root/speech.pdf"));

            expect((result[0].Root as FolderStructure)["speech.pdf"]).toBe(speech);
            expect(speech).not.toHaveProperty("New");
        });

        it("deletes a folder and its content", () => {
            const result = runLikeStrictMode((state) => deleteFolder(state, "/Root/Annexes"));

            expect(result[0]).toEqual({ Root: { "speech.pdf": speech } });
        });

        it("renames a folder, keeping its position", () => {
            const result = runLikeStrictMode((state) => renameFolder(state, "/Root/Annexes", "Appendix"));

            expect(Object.keys(result[0].Root)).toEqual(["speech.pdf", "Appendix"]);
        });

        it("renames a root folder", () => {
            const result = runLikeStrictMode((state) => renameFolder(state, "/Other", "Misc"));

            expect(result[1]).toEqual({ Misc: { "agenda.pdf": agenda } });
        });
    });
});
