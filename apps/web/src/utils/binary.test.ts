import { describe, expect, it } from "vitest";

import { base64ToUint8Array } from "./binary";

describe("base64ToUint8Array", () => {
    it("decodes base64 into bytes", () => {
        expect([...base64ToUint8Array("AAECAw==")]).toEqual([0, 1, 2, 3]);
    });
});
