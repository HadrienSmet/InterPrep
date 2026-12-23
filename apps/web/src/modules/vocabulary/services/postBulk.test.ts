// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeVocabularyTerm } from "@/test/fixtures";
import { call } from "@/utils";

import { postBulk } from "./postBulk";

vi.mock("@/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/utils")>()),
    call: vi.fn(),
}));

const CLIENT_ID = "5d2c7a10-8e4f-4b3a-9c1d-2e6f8a0b4c7d";
const TERM_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

describe("postBulk", () => {
    beforeEach(() => {
        vi.mocked(call).mockReset().mockResolvedValue({ success: true, data: [] });
    });

    it("sends the clientId of a new term (its row is created with it) and only the id of a saved one", async () => {
        const { id: _id, ...newTerm } = makeVocabularyTerm({ clientId: CLIENT_ID });
        const savedTerm = makeVocabularyTerm({ clientId: CLIENT_ID, id: TERM_ID });

        await postBulk({ preparationId: "prep-1", terms: [newTerm, savedTerm], workspaceId: "ws-1" });

        const [params] = vi.mocked(call).mock.calls[0];
        const { body } = params as unknown as { readonly body: { readonly terms: Array<Record<string, unknown>> } };
        const [sentNew, sentSaved] = body.terms;
        expect(sentNew.clientId).toBe(CLIENT_ID);
        expect(sentNew.id).toBeUndefined();
        expect(sentSaved.id).toBe(TERM_ID);
        expect(sentSaved).not.toHaveProperty("clientId");
        expect(Object.keys(sentNew).sort()).toEqual(["clientId", "colorJson", "id", "occurrence", "translations"]);
    });
});
