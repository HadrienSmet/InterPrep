import { describe, expect, it } from "vitest";

import { en } from "./en";
import { fr } from "./fr";

type TranslationTree = Record<string, unknown>;

const collectKeys = (tree: TranslationTree, prefix = ""): Array<string> => (
    Object.entries(tree).flatMap(([key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;

        return (typeof value === "object" && value !== null ? collectKeys(value as TranslationTree, path) : [path]);
    })
);
const collectValues = (tree: TranslationTree): Array<unknown> => (
    Object.values(tree).flatMap((value) => (
        typeof value === "object" && value !== null ? collectValues(value as TranslationTree) : [value]
    ))
);

describe("translations", () => {
    it("define the same keys in English and French", () => {
        const englishKeys = collectKeys(en);
        const frenchKeys = collectKeys(fr);

        expect(frenchKeys.filter((key) => !englishKeys.includes(key))).toEqual([]);
        expect(englishKeys.filter((key) => !frenchKeys.includes(key))).toEqual([]);
    });

    it("translate the folder tree language access label in French", () => {
        expect(fr.translation.folders.languages.tree.access).toBe("Définir la langue des fichiers");
    });

    it("list the password conditions in the same order in both languages", () => {
        const englishConditions = en.translation.auth.password.requirements.conditions;
        const frenchConditions = fr.translation.auth.password.requirements.conditions;

        expect(englishConditions["0"]).toMatch(/\{\{min\}\}.*\{\{max\}\} characters/);
        expect(frenchConditions["0"]).toMatch(/\{\{min\}\}.*\{\{max\}\} caractères/);
        expect(englishConditions["1"]).toMatch(/email/);
        expect(frenchConditions["1"]).toMatch(/email/);
    });

    it.each([["en", en], ["fr", fr]] as const)("contain no empty string in %s", (_locale, translations) => {
        const emptyValues = collectValues(translations).filter((value) => typeof value === "string" && value.trim() === "");

        expect(emptyValues).toEqual([]);
    });
});
