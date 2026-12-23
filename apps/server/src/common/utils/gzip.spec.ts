import { gzipSync } from "zlib";

import { gunzipBufferCapped, gunzipFromBase64, gzipToBase64 } from "./gzip";

describe("gzip helpers", () => {
    it("round-trips UTF-8 text, including non-ASCII characters", () => {
        const input = JSON.stringify({ note: "Assemblée générale — 国连 🙂", page: 3 });

        expect(gunzipFromBase64(gzipToBase64(input).b64)).toBe(input);
    });

    it("reports raw size in UTF-8 bytes, not characters", () => {
        const { rawBytes } = gzipToBase64("é");

        expect(rawBytes).toBe(2);
    });

    it("compresses repetitive payloads and reports the compressed size", () => {
        const { b64, gzBytes, rawBytes } = gzipToBase64("highlight;".repeat(1000));

        expect(gzBytes).toBeLessThan(rawBytes);
        expect(Buffer.from(b64, "base64")).toHaveLength(gzBytes);
    });

    it("throws on input that is not gzip data", () => {
        expect(() => gunzipFromBase64(Buffer.from("plain text").toString("base64"))).toThrow();
    });
});

describe("gunzipBufferCapped", () => {
	it("round-trips UTF-8 text under the cap", () => {
		const input = "enc:v2:Assemblée générale — 国连";

		expect(gunzipBufferCapped(gzipSync(Buffer.from(input, "utf8")), 1024)).toBe(input);
	});

	it("throws when the decompressed output is above the cap (gzip bomb)", () => {
		const bomb = gzipSync(Buffer.alloc(1024 * 1024));

		expect(bomb.length).toBeLessThan(10 * 1024);
		expect(() => gunzipBufferCapped(bomb, 1024)).toThrow();
	});

	it("throws on input that is not gzip data", () => {
		expect(() => gunzipBufferCapped(Buffer.from("plain text"), 1024)).toThrow();
	});
});
