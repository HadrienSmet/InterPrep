// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { importTestKey, OTHER_RAW_KEY_HEX } from "@/test/crypto";
import { CIPHER_CONTEXTS, decryptField, encryptField, isEncryptedField } from "@/utils";

import { decryptColorPanelNames, encryptColorPanelNames, getLockedColorPanel, isColorNameTaken } from "./panelNames";

/** Former unbound envelope ("Leonor" without AAD): only used as an unreadable input */
const LEONOR_FIELD_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";

const PANEL_ID = "3f0c8d2a-6b1e-4c7d-9a2f-1e5b7c9d0a4b";
const SWATCH_1 = "11111111-1111-4111-8111-111111111111";
const SWATCH_2 = "22222222-2222-4222-8222-222222222222";
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PLACEHOLDER = "Unreadable item";

const PANEL = {
    colors: [
        { id: SWATCH_1, name: "Sources", value: "rgb(230,0,0)" },
        { id: SWATCH_2, name: "Countries", value: "rgb(0,0,230)" },
    ],
    id: PANEL_ID,
    name: "Default",
};

describe("colour panel names (S7, bound to their panel / swatch)", () => {
    it("encrypts the panel and swatch names only, each bound to its own id (ids and colour values stay in clear)", async () => {
        const key = await importTestKey();

        const encrypted = await encryptColorPanelNames(key, PANEL);

        expect(isEncryptedField(encrypted.name)).toBe(true);
        expect(encrypted.colors.every(color => isEncryptedField(color.name))).toBe(true);
        expect(encrypted.colors.map(({ id, value }) => ({ id, value }))).toEqual(PANEL.colors.map(({ id, value }) => ({ id, value })));
        expect(JSON.stringify(encrypted)).not.toContain("Sources");
        expect(await decryptField(key, encrypted.name, CIPHER_CONTEXTS.colorPanelName(PANEL_ID))).toBe("Default");
        expect(await decryptField(key, encrypted.colors[0].name, CIPHER_CONTEXTS.colorSwatchName(SWATCH_1))).toBe("Sources");
        await expect(decryptField(key, encrypted.colors[0].name, CIPHER_CONTEXTS.colorSwatchName(SWATCH_2))).rejects.toThrow();
        await expect(decryptField(key, encrypted.name, CIPHER_CONTEXTS.colorSwatchName(PANEL_ID))).rejects.toThrow();
    });

    it("gives a new panel and its new swatches a client UUID v4 id before encryption", async () => {
        const key = await importTestKey();

        const encrypted = await encryptColorPanelNames(key, {
            colors: [{ name: "Sources", value: "rgb(230,0,0)" }],
            name: "New",
            workspaceId: "kept",
        });

        expect(encrypted.id).toMatch(UUID_V4_PATTERN);
        expect(encrypted.colors[0].id).toMatch(UUID_V4_PATTERN);
        expect(encrypted.workspaceId).toBe("kept");
        expect(await decryptField(key, encrypted.name, CIPHER_CONTEXTS.colorPanelName(encrypted.id))).toBe("New");
        expect(await decryptField(key, encrypted.colors[0].name, CIPHER_CONTEXTS.colorSwatchName(encrypted.colors[0].id))).toBe("Sources");
    });

    it("gives a swatch added to an existing panel an id, keeping the existing ids", async () => {
        const key = await importTestKey();
        // A swatch added in the form has no id at runtime, even though the panel is typed as saved
        const newSwatch = { name: "Speakers", value: "rgb(0,230,0)" } as typeof PANEL.colors[number];

        const encrypted = await encryptColorPanelNames(key, { ...PANEL, colors: [...PANEL.colors, newSwatch] });

        expect(encrypted.id).toBe(PANEL_ID);
        expect(encrypted.colors.slice(0, 2).map(({ id }) => id)).toEqual([SWATCH_1, SWATCH_2]);
        expect(encrypted.colors[2].id).toMatch(UUID_V4_PATTERN);
        expect(await decryptField(key, encrypted.colors[2].name, CIPHER_CONTEXTS.colorSwatchName(encrypted.colors[2].id))).toBe("Speakers");
    });

    it("decrypts them back, sorted by name like the server used to do", async () => {
        const key = await importTestKey();

        const decrypted = await decryptColorPanelNames(key, await encryptColorPanelNames(key, PANEL), PLACEHOLDER);

        expect(decrypted.name).toBe("Default");
        expect(decrypted.colors.map(({ name }) => name)).toEqual(["Countries", "Sources"]);
    });

    it("shows a placeholder for swapped names, plaintext, v1, foreign-key and non-UUID values (A11)", async () => {
        const key = await importTestKey();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const encrypted = await encryptColorPanelNames(key, PANEL);
        const swapped = {
            ...encrypted,
            colors: [{ ...encrypted.colors[0], name: encrypted.colors[1].name }, { ...encrypted.colors[1], name: encrypted.colors[0].name }],
        };

        expect((await decryptColorPanelNames(key, swapped, PLACEHOLDER)).colors.map(({ name }) => name)).toEqual([PLACEHOLDER, PLACEHOLDER]);
        // Panel name moved onto a swatch, and the reverse
        const crossed = { ...encrypted, colors: [{ ...encrypted.colors[0], name: encrypted.name }], name: encrypted.colors[0].name };
        const crossedDecrypted = await decryptColorPanelNames(key, crossed, PLACEHOLDER);
        expect(crossedDecrypted.name).toBe(PLACEHOLDER);
        expect(crossedDecrypted.colors[0].name).toBe(PLACEHOLDER);

        const foreign = await encryptField(await importTestKey(OTHER_RAW_KEY_HEX), "x", CIPHER_CONTEXTS.colorSwatchName(SWATCH_2));
        const broken = {
            ...encrypted,
            colors: [
                { ...encrypted.colors[0], name: "Plaintext" },
                { ...encrypted.colors[1], name: foreign },
                { id: "c3", name: encrypted.colors[1].name, value: "x" },
            ],
            name: LEONOR_FIELD_ENVELOPE,
        };
        const decrypted = await decryptColorPanelNames(key, broken, PLACEHOLDER);

        expect(decrypted.name).toBe(PLACEHOLDER);
        expect(decrypted.colors.map(({ name }) => name)).toEqual([PLACEHOLDER, PLACEHOLDER, PLACEHOLDER]);
    });

    it("sends unreadable names back as received, never re-encrypted, and encrypts names typed by the user (S8)", async () => {
        const key = await importTestKey();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const injectedName = "Injected phishing name";
        const readableName = await encryptField(key, "Sources", CIPHER_CONTEXTS.colorSwatchName(SWATCH_1));
        const stored = { ...PANEL, colors: [{ ...PANEL.colors[0], name: readableName }, { ...PANEL.colors[1], name: injectedName }], name: LEONOR_FIELD_ENVELOPE };
        const decrypted = await decryptColorPanelNames(key, stored, PLACEHOLDER);

        const sent = await encryptColorPanelNames(key, { ...decrypted, colors: [...decrypted.colors, { id: "33333333-3333-4333-8333-333333333333", name: PLACEHOLDER, value: "x" }] });

        expect(sent.name).toBe(LEONOR_FIELD_ENVELOPE);
        expect(sent.colors.find(color => color.id === SWATCH_2)?.name).toBe(injectedName);
        const resentName = sent.colors.find(color => color.id === SWATCH_1)!.name;
        expect(await decryptField(key, resentName, CIPHER_CONTEXTS.colorSwatchName(SWATCH_1))).toBe("Sources");
        // Another swatch whose name happens to be the placeholder text is a typed value: encrypted
        expect(isEncryptedField(sent.colors.find(color => color.id === "33333333-3333-4333-8333-333333333333")?.name)).toBe(true);
        const renamed = await encryptColorPanelNames(key, { ...decrypted, name: "Renamed" });
        expect(await decryptField(key, renamed.name, CIPHER_CONTEXTS.colorPanelName(PANEL_ID))).toBe("Renamed");
    });

    it("hides envelopes while the session is locked", async () => {
        const key = await importTestKey();

        const locked = getLockedColorPanel(await encryptColorPanelNames(key, PANEL));

        expect(locked.name).toBe("");
        expect(locked.colors.map(({ name }) => name)).toEqual(["", ""]);
    });

    it("checks name uniqueness in the panel client-side (trimmed, case-insensitive)", () => {
        expect(isColorNameTaken(PANEL.colors, " sources ")).toBe(true);
        expect(isColorNameTaken(PANEL.colors, "Speakers")).toBe(false);
    });
});
