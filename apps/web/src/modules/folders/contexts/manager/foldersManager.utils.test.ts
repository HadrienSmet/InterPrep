import { describe, expect, it } from "vitest";

import { FolderStructure } from "@repo/types";

import { makePdfMetadata } from "@/test/fixtures";

import {
    browseStructureToActionOnFile,
    findFile,
    getPdfMetadata,
    getTargetKeys,
    isPdfMetadata,
} from "./foldersManager.utils";

const speech = makePdfMetadata("speech.pdf");
const glossary = makePdfMetadata("glossary.pdf");
const agenda = makePdfMetadata("agenda.pdf");

const TREE: FolderStructure = {
    Root: {
        "speech.pdf": speech,
        Annexes: {
            "glossary.pdf": glossary,
        },
    },
};
const OTHER_TREE: FolderStructure = { Other: { "agenda.pdf": agenda } };

describe("isPdfMetadata", () => {
    it("recognises a file entry", () => {
        expect(isPdfMetadata(speech)).toBe(true);
    });

    it("treats a folder as not a file", () => {
        expect(isPdfMetadata({ "speech.pdf": speech })).toBe(false);
    });

    it("recognises a saved file whose content is not loaded yet (A15)", () => {
        expect(isPdfMetadata({ id: "file-1", name: "speech.pdf", s3Key: "pdf/key" })).toBe(true);
    });

    it("treats a folder holding entries named id and name as a folder", () => {
        expect(isPdfMetadata({ id: speech, name: glossary })).toBe(false);
    });
});

describe("getPdfMetadata", () => {
    it("finds a nested file by its absolute path (leading slash)", () => {
        expect(getPdfMetadata(TREE, "/Root/Annexes/glossary.pdf")).toBe(glossary);
    });

    it("accepts the same path without leading slash, like findFile", () => {
        expect(getPdfMetadata(TREE, "Root/Annexes/glossary.pdf")).toBe(glossary);
    });

    it("returns null when the path points to a folder or does not exist", () => {
        expect(getPdfMetadata(TREE, "/Root/Annexes")).toBeNull();
        expect(getPdfMetadata(TREE, "/Root/missing.pdf")).toBeNull();
    });
});

describe("findFile", () => {
    it("searches every root and returns the file with its path (no leading slash)", () => {
        expect(findFile([TREE, OTHER_TREE], "Other/agenda.pdf")).toEqual({ fileInStructure: agenda, path: "Other/agenda.pdf" });
    });

    it("accepts the same path with a leading slash, like getPdfMetadata, and returns it without", () => {
        expect(findFile([TREE, OTHER_TREE], "/Other/agenda.pdf")).toEqual({ fileInStructure: agenda, path: "Other/agenda.pdf" });
    });

    it("returns an empty result when nothing matches", () => {
        expect(findFile([TREE], "Root/nope.pdf")).toEqual({ fileInStructure: null, path: "" });
    });
});

describe("getTargetKeys", () => {
    it("splits a path into its segments, ignoring empty ones", () => {
        expect(getTargetKeys("/Root//Annexes/glossary.pdf")).toEqual(["Root", "Annexes", "glossary.pdf"]);
    });
});

describe("browseStructureToActionOnFile", () => {
    it("passes each file with its key path to the visitor and keeps the folder layout", () => {
        const visited: Array<string> = [];

        const result = browseStructureToActionOnFile(TREE, (key, value, path) => {
            visited.push(path.join("/"));
            return ([key, value]);
        });

        expect(visited).toEqual(["Root/speech.pdf", "Root/Annexes/glossary.pdf"]);
        expect(result).toEqual(TREE);
    });

    it("renames a file when the visitor returns a new key", () => {
        const result = browseStructureToActionOnFile(TREE, (key, value) => (
            key === "speech.pdf" ? ["keynote.pdf", { ...value, name: "keynote.pdf" }] : [key, value]
        ));

        expect(Object.keys(result.Root)).toEqual(["keynote.pdf", "Annexes"]);
    });

    it("removes a file when the visitor returns null, keeping the (now empty) folder", () => {
        const result = browseStructureToActionOnFile(TREE, (key, value) => (key === "glossary.pdf" ? null : [key, value]));

        expect(result).toEqual({ Root: { "speech.pdf": speech, Annexes: {} } });
    });

    it("does not mutate the input structure", () => {
        browseStructureToActionOnFile(TREE, () => null);

        expect(getPdfMetadata(TREE, "/Root/speech.pdf")).toBe(speech);
    });
});
