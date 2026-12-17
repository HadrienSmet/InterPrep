import { BadRequestException } from "@nestjs/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { EncryptionMigrationService } from "./encryption-migration.service";

const USER_ID = "user-1";
/** Shape-valid envelopes (the server never decrypts them) */
const ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsMlA-iy_cl6iOTdlvRQl3lN1sngXQB1w";
const OTHER_ENVELOPE = "enc:v1:AQIDBAUGBwgJCgsM9ymiy_6UUPpB9XbXc7-hrT2OgOLqKFKDApNtFjiHTvzxmQY";

describe("EncryptionMigrationService", () => {
	let prisma: PrismaMock;
	let service: EncryptionMigrationService;

	beforeEach(() => {
		prisma = createPrismaMock();
		service = new EncryptionMigrationService(asPrismaService(prisma));
		for (const model of ["workspace", "preparation", "pdfFile", "vocabularyOccurrence", "vocabularyTerm", "colorPanel", "colorSwatch"] as const) {
			prisma[model].updateMany.mockResolvedValue({ count: 1 });
		}
	});

	it("swaps a workspace name only if it is still the legacy value AND owned by the user", async () => {
		await expect(service.migrate(USER_ID, { workspaces: [{ id: "ws-1", name: { from: "Default", to: ENVELOPE } }] }))
			.resolves.toEqual({ updated: 1, skipped: 0 });

		expect(prisma.workspace.updateMany).toHaveBeenCalledWith({
			where: { id: "ws-1", name: "Default", userId: USER_ID },
			data: { name: ENVELOPE },
		});
	});

	it("checks ownership through the workspace for preparations, files and occurrences", async () => {
		await service.migrate(USER_ID, {
			occurrences: [{ filePath: { from: "/Root/a.pdf", to: ENVELOPE }, pageIndex: 2, pdfFileId: "file-1", termId: "term-1" }],
			pdfFiles: [{ id: "file-1", name: { from: "a.pdf", to: ENVELOPE }, filePath: { from: "/Root", to: OTHER_ENVELOPE } }],
			preparations: [{ id: "prep-1", title: { from: "OMS", to: ENVELOPE } }],
		});

		expect(prisma.preparation.updateMany).toHaveBeenCalledWith({
			where: { id: "prep-1", title: "OMS", workspace: { userId: USER_ID } },
			data: { title: ENVELOPE },
		});
		expect(prisma.pdfFile.updateMany).toHaveBeenCalledWith({
			where: { id: "file-1", name: "a.pdf", preparation: { workspace: { userId: USER_ID } } },
			data: { name: ENVELOPE },
		});
		expect(prisma.pdfFile.updateMany).toHaveBeenCalledWith({
			where: { id: "file-1", filePath: "/Root", preparation: { workspace: { userId: USER_ID } } },
			data: { filePath: OTHER_ENVELOPE },
		});
		expect(prisma.vocabularyOccurrence.updateMany).toHaveBeenCalledWith({
			where: {
				filePath: "/Root/a.pdf",
				pageIndex: 2,
				pdfFile: { preparation: { workspace: { userId: USER_ID } } },
				pdfFileId: "file-1",
				termId: "term-1",
			},
			data: { filePath: ENVELOPE },
		});
	});

	it("swaps term translations only if the whole stored map still equals the one read, for terms of an owned workspace", async () => {
		const from = { en: "climate change", fr: "", de: ENVELOPE };
		const to = { en: OTHER_ENVELOPE, fr: "", de: ENVELOPE };

		await service.migrate(USER_ID, { terms: [{ id: "term-1", translations: { from, to } }] });

		expect(prisma.vocabularyTerm.updateMany).toHaveBeenCalledWith({
			where: { id: "term-1", translations: { equals: from }, workspaces: { some: { workspace: { userId: USER_ID } } } },
			data: { translations: to },
		});
	});

	it("swaps colour panel and swatch names only if unchanged AND owned by the user (S7)", async () => {
		await expect(service.migrate(USER_ID, {
			colorPanels: [{ id: "panel-1", name: { from: "Default", to: ENVELOPE } }],
			colorSwatches: [{ id: "swatch-1", name: { from: "Countries", to: OTHER_ENVELOPE } }],
		})).resolves.toEqual({ updated: 2, skipped: 0 });

		expect(prisma.colorPanel.updateMany).toHaveBeenCalledWith({
			where: { id: "panel-1", name: "Default", userId: USER_ID },
			data: { name: ENVELOPE },
		});
		expect(prisma.colorSwatch.updateMany).toHaveBeenCalledWith({
			where: { id: "swatch-1", name: "Countries", panel: { userId: USER_ID } },
			data: { name: OTHER_ENVELOPE },
		});
	});

	it("refuses to replace an encrypted colour name or to write a plaintext one (S7)", async () => {
		await expect(service.migrate(USER_ID, { colorSwatches: [{ id: "swatch-1", name: { from: ENVELOPE, to: OTHER_ENVELOPE } }] }))
			.rejects.toBeInstanceOf(BadRequestException);
		await expect(service.migrate(USER_ID, { colorPanels: [{ id: "panel-1", name: { from: "Default", to: "Plain" } }] }))
			.rejects.toBeInstanceOf(BadRequestException);
		expect(prisma.colorPanel.updateMany).not.toHaveBeenCalled();
		expect(prisma.colorSwatch.updateMany).not.toHaveBeenCalled();
	});

	it("counts rows that changed meanwhile (other tab, edit, other user) as skipped, without failing", async () => {
		prisma.workspace.updateMany.mockResolvedValueOnce({ count: 0 });

		await expect(service.migrate(USER_ID, {
			workspaces: [
				{ id: "ws-1", name: { from: "A", to: ENVELOPE } },
				{ id: "ws-2", name: { from: "B", to: ENVELOPE } },
			],
		})).resolves.toEqual({ updated: 1, skipped: 1 });
	});

	it("retries a transient database error", async () => {
		prisma.preparation.updateMany
			.mockRejectedValueOnce(Object.assign(new Error("closed"), { code: "P1017" }))
			.mockResolvedValueOnce({ count: 1 });

		await expect(service.migrate(USER_ID, { preparations: [{ id: "prep-1", title: { from: "OMS", to: ENVELOPE } }] }))
			.resolves.toEqual({ updated: 1, skipped: 0 });
	});

	describe("only ever replaces plaintext by an envelope (whole batch rejected before any write)", () => {
		const expectRejected = async (dto: Parameters<EncryptionMigrationService["migrate"]>[1]) => {
			await expect(service.migrate(USER_ID, dto)).rejects.toBeInstanceOf(BadRequestException);
			expect(prisma.workspace.updateMany).not.toHaveBeenCalled();
			expect(prisma.vocabularyTerm.updateMany).not.toHaveBeenCalled();
		};

		it("rejects an already encrypted `from` or a plaintext `to`", async () => {
			await expectRejected({ workspaces: [{ id: "ws-1", name: { from: ENVELOPE, to: OTHER_ENVELOPE } }] });
			await expectRejected({ workspaces: [{ id: "ws-1", name: { from: "A", to: "B" } }] });
		});

		it("rejects a later invalid item without writing the valid earlier ones", async () => {
			await expectRejected({
				workspaces: [{ id: "ws-1", name: { from: "A", to: ENVELOPE } }],
				terms: [{ id: "t", translations: { from: { en: "a" }, to: { en: "b" } } }],
			});
		});

		it("rejects translations that add, drop or decrypt a locale, or change nothing", async () => {
			await expectRejected({ terms: [{ id: "t", translations: { from: { en: "a" }, to: { en: ENVELOPE, fr: ENVELOPE } } }] });
			await expectRejected({ terms: [{ id: "t", translations: { from: { en: "a", fr: "b" }, to: { en: ENVELOPE } } }] });
			await expectRejected({ terms: [{ id: "t", translations: { from: { en: ENVELOPE }, to: { en: "a" } } }] });
			await expectRejected({ terms: [{ id: "t", translations: { from: { en: "" }, to: { en: ENVELOPE } } }] });
			await expectRejected({ terms: [{ id: "t", translations: { from: { en: ENVELOPE }, to: { en: ENVELOPE } } }] });
			await expectRejected({ terms: [{ id: "t", translations: { from: {}, to: {} } }] });
		});

		it("rejects a file item without any field", async () => {
			await expect(service.migrate(USER_ID, { pdfFiles: [{ id: "file-1" }] })).rejects.toBeInstanceOf(BadRequestException);
		});
	});
});
