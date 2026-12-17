import { describe, expect, it } from "vitest";

import { FolderStructure } from "@repo/types";

import { makePdfMetadata } from "@/test/fixtures";

import { unwrapDroppedRootFolder } from "./droppedRoot";

describe("unwrapDroppedRootFolder", () => {
	const speech = makePdfMetadata("speech.pdf");
	const annex = makePdfMetadata("annex.pdf");

	it("uses the single dropped folder as the preparation: name as title, content without the root level", () => {
		const content: FolderStructure = { "speech.pdf": speech, annexes: { "annex.pdf": annex } };

		expect(unwrapDroppedRootFolder({ "UN Summit": content }, true)).toEqual({ folder: content, title: "UN Summit" });
	});

	it("keeps the dropped structure when the title was already set", () => {
		const folder: FolderStructure = { "UN Summit": { "speech.pdf": speech } };

		expect(unwrapDroppedRootFolder(folder, false)).toEqual({ folder });
	});

	it("keeps the dropped structure for loose files, several roots or an empty folder", () => {
		const looseFile: FolderStructure = { "speech.pdf": speech };
		const severalRoots: FolderStructure = { a: { "speech.pdf": speech }, b: { "annex.pdf": annex } };
		const emptyFolder: FolderStructure = { empty: {} };

		expect(unwrapDroppedRootFolder(looseFile, true)).toEqual({ folder: looseFile });
		expect(unwrapDroppedRootFolder(severalRoots, true)).toEqual({ folder: severalRoots });
		expect(unwrapDroppedRootFolder(emptyFolder, true)).toEqual({ folder: emptyFolder });
	});
});
