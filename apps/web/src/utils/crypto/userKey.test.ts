// @vitest-environment node
import { describe, expect, it } from "vitest";

import { toArrayBuffer } from "./userKey";

describe("toArrayBuffer", () => {
    it("returns a standalone buffer holding exactly the bytes of the view", () => {
        const source = new Uint8Array([9, 9, 1, 2, 3, 9]);

        const buffer = toArrayBuffer(source.subarray(2, 5));

        expect(buffer.byteLength).toBe(3);
        expect([...new Uint8Array(buffer)]).toEqual([1, 2, 3]);
    });
});
