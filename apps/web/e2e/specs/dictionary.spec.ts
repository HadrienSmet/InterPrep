import JSZip from "jszip";

import { seededTerm, seedPreparation } from "../fixtures/seeds";
import { expect, test } from "../fixtures/test";

test.describe("Dictionary", () => {
	test.beforeEach(async ({ backend, user }) => {
		await seedPreparation(backend, user, {
			terms: [seededTerm("renewable energy", "énergie renouvelable"), seededTerm("carbon neutrality", "neutralité carbone")],
			title: "Energy forum",
		});
	});

	test("lists every vocabulary term of the workspace, decrypted", async ({ dictionary, shell, signIn }) => {
		await signIn();
		await shell.goTo("dictionary");

		await expect(dictionary.rows).toHaveCount(2);
		await expect(dictionary.row("renewable energy")).toContainText("énergie renouvelable");
		await expect(dictionary.row("carbon neutrality")).toContainText("neutralité carbone");
	});

	test("exports the vocabulary to an Excel file", async ({ dictionary, page, shell, signIn }) => {
		await signIn();
		await shell.goTo("dictionary");
		await expect(dictionary.rows).toHaveCount(2);

		const [download] = await Promise.all([page.waitForEvent("download"), dictionary.exportButton.click()]);

		expect(download.suggestedFilename()).toBe("vocabulary.xlsx");
		// An .xlsx is a zip: its shared strings hold the cell texts
		const stream = await download.createReadStream();
		const chunks: Array<Uint8Array<ArrayBuffer>> = [];
		for await (const chunk of stream) chunks.push(chunk as Uint8Array<ArrayBuffer>);
		const workbook = await JSZip.loadAsync(new Blob(chunks).arrayBuffer());
		const sharedStrings = await workbook.file("xl/sharedStrings.xml")!.async("string");
		for (const text of ["renewable energy", "énergie renouvelable", "carbon neutrality", "neutralité carbone"]) {
			expect(sharedStrings).toContain(text);
		}
	});
});
