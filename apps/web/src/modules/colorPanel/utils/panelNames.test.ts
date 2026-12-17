// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { importTestKey, OTHER_RAW_KEY_HEX } from "@/test/crypto";
import { encryptField, isEncryptedField } from "@/utils";

import { decryptColorPanelNames, encryptColorPanelNames, getLockedColorPanel, isColorNameTaken } from "./panelNames";

const PANEL = {
    colors: [
        { id: "c1", name: "Sources", value: "rgb(230,0,0)" },
        { id: "c2", name: "Countries", value: "rgb(0,0,230)" },
    ],
    id: "panel-1",
    name: "Default",
};

describe("colour panel names (S7)", () => {
    it("encrypts the panel and swatch names only (ids and colour values stay in clear)", async () => {
        const key = await importTestKey();

        const encrypted = await encryptColorPanelNames(key, PANEL);

        expect(isEncryptedField(encrypted.name)).toBe(true);
        expect(encrypted.colors.every(color => isEncryptedField(color.name))).toBe(true);
        expect(encrypted.colors.map(({ id, value }) => ({ id, value }))).toEqual(PANEL.colors.map(({ id, value }) => ({ id, value })));
        expect(JSON.stringify(encrypted)).not.toContain("Sources");
    });

    it("decrypts them back, sorted by name like the server used to do", async () => {
        const key = await importTestKey();

        const decrypted = await decryptColorPanelNames(key, await encryptColorPanelNames(key, PANEL), "Unreadable item");

        expect(decrypted.name).toBe("Default");
        expect(decrypted.colors.map(({ name }) => name)).toEqual(["Countries", "Sources"]);
    });

    it("reads legacy plaintext names and shows a placeholder for an undecryptable one (A11)", async () => {
        const key = await importTestKey();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const broken = { ...PANEL, colors: [PANEL.colors[0], { ...PANEL.colors[1], name: await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "x") }] };

        const decrypted = await decryptColorPanelNames(key, broken, "Unreadable item");

        expect(decrypted.name).toBe("Default");
        expect(decrypted.colors.map(({ name }) => name)).toEqual(["Sources", "Unreadable item"]);
    });

    it("sends unreadable names back unchanged when the panel is updated, and encrypts names typed by the user (S8)", async () => {
        const key = await importTestKey();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const foreignName = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "x");
        const foreignPanelName = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "y");
        const stored = { ...PANEL, colors: [PANEL.colors[0], { ...PANEL.colors[1], name: foreignName }], name: foreignPanelName };
        const decrypted = await decryptColorPanelNames(key, stored, "Unreadable item");

        const sent = await encryptColorPanelNames(key, { ...decrypted, colors: [...decrypted.colors, { id: "c3", name: "Unreadable item", value: "x" }] });

        expect(sent.name).toBe(foreignPanelName);
        expect(sent.colors.find(color => color.id === "c2")?.name).toBe(foreignName);
        expect(sent.colors.find(color => color.id === "c3")?.name).not.toBe(foreignName);
        expect((await encryptColorPanelNames(key, { ...decrypted, name: "Renamed" })).name).not.toBe(foreignPanelName);
    });

    it("hides envelopes while the session is locked", async () => {
        const key = await importTestKey();

        const locked = getLockedColorPanel(await encryptColorPanelNames(key, { ...PANEL, colors: [PANEL.colors[0], { id: "c3", name: "Legacy", value: "x" }] }));

        expect(locked.name).toBe("");
        expect(locked.colors.map(({ name }) => name)).toEqual(["", ""]);
        expect(getLockedColorPanel(PANEL).colors[0].name).toBe("Sources");
    });

    it("checks name uniqueness in the panel client-side (trimmed, case-insensitive)", () => {
        expect(isColorNameTaken(PANEL.colors, " sources ")).toBe(true);
        expect(isColorNameTaken(PANEL.colors, "Speakers")).toBe(false);
    });
});
