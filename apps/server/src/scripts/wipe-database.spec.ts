import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { PrismaClient } from "@prisma/client";

import { createPrismaMock, PrismaMock } from "../test-utils/prisma.mock";

import {
	isWipeableKey,
	parseArgs,
	parseDatabaseTarget,
	runWipe,
	TABLES_IN_DELETION_ORDER,
} from "./wipe-database";

const DATABASE_URL = "postgresql://db_user:s3cr3t-pass@db.example.net:5432/leonor_staging?schema=public";
const DATABASE_NAME = "leonor_staging";
const BUCKET = "test-bucket";
const USER_ID = "3f0b8c1e-2d4a-4b6f-9e1a-7c5d2b8a0f11";
const OTHER_DB_USER_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const USER_EMAIL = "interpreter@example.org";
const OWN_KEY = `pdf/2026-03-04/${USER_ID}/0d9e2f4a-1b3c-4d5e-8f70-123456789abc.pdf`;
const ORPHAN_KEY = `pdf/2026-03-05/${USER_ID}/1e0f3a5b-2c4d-4e6f-9a81-23456789abcd.pdf`;
const OTHER_ENV_KEY = `pdf/2026-03-04/${OTHER_DB_USER_ID}/2f1a4b6c-3d5e-4f70-8b92-3456789abcde.pdf`;

// prisma model delegate -> table name, in deletion order
const DELEGATES_IN_DELETION_ORDER = [
	"vocabularyOccurrence",
	"preparationVocabularyTerm",
	"workspaceVocabularyTerm",
	"vocabularyTerm",
	"pdfFile",
	"preparation",
	"workspace",
	"colorSwatch",
	"colorPanel",
	"user",
] as const;

type S3Fixture = {
	readonly listedPages: Array<Array<{ readonly Key: string; readonly Size: number; }>>;
	readonly deleteErrorsPerBatch?: number;
};

const createS3Mock = (fixture: S3Fixture) => {
	const send = jest.fn(async (command: unknown) => {
		if (command instanceof ListObjectsV2Command) {
			const pageIndex = command.input.ContinuationToken ? Number(command.input.ContinuationToken) : 0;
			const isLastPage = pageIndex >= fixture.listedPages.length - 1;

			return {
				Contents: fixture.listedPages[pageIndex] ?? [],
				IsTruncated: !isLastPage,
				NextContinuationToken: isLastPage ? undefined : String(pageIndex + 1),
			};
		}
		if (command instanceof DeleteObjectsCommand) {
			const errorCount = fixture.deleteErrorsPerBatch ?? 0;
			return { Errors: Array.from({ length: errorCount }, () => ({ Code: "AccessDenied" })) };
		}
		throw new Error("Unexpected S3 command");
	});

	return { send };
};

type S3Mock = ReturnType<typeof createS3Mock>;

const getDeleteCommands = (s3: S3Mock): Array<DeleteObjectsCommand> => (
	s3.send.mock.calls
		.map(([command]) => command)
		.filter((command): command is DeleteObjectsCommand => command instanceof DeleteObjectsCommand)
);

/** Rows exist until `user.deleteMany` (the transaction) ran, then every count is 0 */
const seedPrisma = (prisma: PrismaMock, options: { readonly rowCount: number; readonly userIds: Array<string>; readonly s3Keys: Array<string>; }) => {
	let isWiped = false;

	DELEGATES_IN_DELETION_ORDER.forEach((delegate) => {
		prisma[delegate].count.mockImplementation(async () => (isWiped ? 0 : options.rowCount));
		prisma[delegate].deleteMany.mockImplementation(async () => {
			if (delegate === "user") {
				isWiped = true;
			}
			return { count: options.rowCount };
		});
	});
	prisma.user.findMany.mockImplementation(async () => (isWiped ? [] : options.userIds.map((id) => ({ id }))));
	prisma.pdfFile.findMany.mockImplementation(async () => (isWiped ? [] : options.s3Keys.map((s3Key) => ({ s3Key }))));
};

describe("wipe-database", () => {
	let prisma: PrismaMock;
	let logLines: Array<string>;

	const run = (s3: S3Mock, argv: Array<string>, databaseUrl: string | undefined = DATABASE_URL) => runWipe({
		prisma: prisma as unknown as PrismaClient,
		s3: s3 as unknown as S3Client,
		bucket: BUCKET,
		argv,
		databaseUrl,
		log: (line) => logLines.push(line),
	});

	const expectNoPrismaCall = () => {
		DELEGATES_IN_DELETION_ORDER.forEach((delegate) => {
			Object.values(prisma[delegate]).forEach((method) => expect(method).not.toHaveBeenCalled());
		});
		expect(prisma.$transaction).not.toHaveBeenCalled();
	};

	beforeEach(() => {
		prisma = createPrismaMock();
		logLines = [];
	});

	describe("parseArgs", () => {
		it("defaults to a dry run", () => {
			expect(parseArgs([])).toEqual({ mode: "dry-run" });
		});

		it("accepts --execute --confirm <name> in any order", () => {
			expect(parseArgs(["--execute", "--confirm", "db"])).toEqual({ mode: "execute", confirm: "db" });
			expect(parseArgs(["--confirm", "db", "--execute"])).toEqual({ mode: "execute", confirm: "db" });
		});

		it.each([
			[["--force"]],
			[["db"]],
			[["--execute"]],
			[["--execute", "--confirm"]],
			[["--execute", "--confirm", "--other"]],
			[["--confirm", "db"]],
		])("refuses %j", (argv) => {
			expect(() => parseArgs(argv)).toThrow();
		});
	});

	describe("parseDatabaseTarget", () => {
		it("returns the database name and host, never the credentials", () => {
			const target = parseDatabaseTarget(DATABASE_URL);

			expect(target).toEqual({ name: DATABASE_NAME, host: "db.example.net:5432" });
			expect(JSON.stringify(target)).not.toContain("db_user");
			expect(JSON.stringify(target)).not.toContain("s3cr3t-pass");
		});

		it.each([
			["postgresql://user:pass@host:5432"],
			["postgresql://user:pass@host:5432/"],
			["not a url"],
			["postgres:leonor"],
			[""],
		])("refuses %j", (databaseUrl) => {
			expect(() => parseDatabaseTarget(databaseUrl)).toThrow();
		});

		it("does not echo the URL in its errors", () => {
			expect(() => parseDatabaseTarget("postgresql://u:s3cr3t-pass@host:99999/db")).toThrow(/^(?!.*s3cr3t-pass)/);
		});
	});

	describe("isWipeableKey", () => {
		const userIds = new Set([USER_ID]);

		it("accepts pdf/<date>/<user of the database>/<file>", () => {
			expect(isWipeableKey(OWN_KEY, userIds)).toBe(true);
		});

		it.each([
			[OTHER_ENV_KEY],
			[`img/2026-03-04/${USER_ID}/file.pdf`],
			[`pdf/2026-03-04/${USER_ID}/extra/file.pdf`],
			[`pdf/${USER_ID}/file.pdf`],
			[`pdf/2026-03-04/${USER_ID}/`],
			[`pdf//${USER_ID}/file.pdf`],
			[`pdf/../${USER_ID}/file.pdf`],
			[`/pdf/2026-03-04/${USER_ID}/file.pdf`],
		])("refuses %s", (key) => {
			expect(isWipeableKey(key, userIds)).toBe(false);
		});
	});

	describe("runWipe", () => {
		it.each([
			[["--execute"]],
			[["--execute", "--confirm", "leonor_prod"]],
			[["--unknown"]],
		])("refuses %j before any Prisma or S3 call", async (argv) => {
			const s3 = createS3Mock({ listedPages: [[]] });

			await expect(run(s3, argv)).resolves.toBe(1);

			expectNoPrismaCall();
			expect(s3.send).not.toHaveBeenCalled();
		});

		it("refuses a DATABASE_URL without a database name before any call", async () => {
			const s3 = createS3Mock({ listedPages: [[]] });

			await expect(run(s3, ["--execute", "--confirm", DATABASE_NAME], "postgresql://u:p@host/")).resolves.toBe(1);

			expectNoPrismaCall();
			expect(s3.send).not.toHaveBeenCalled();
		});

		it("dry run counts everything and deletes nothing", async () => {
			seedPrisma(prisma, { rowCount: 3, userIds: [USER_ID], s3Keys: [OWN_KEY] });
			const s3 = createS3Mock({ listedPages: [[{ Key: OWN_KEY, Size: 100 }, { Key: ORPHAN_KEY, Size: 50 }, { Key: OTHER_ENV_KEY, Size: 7 }]] });

			await expect(run(s3, [])).resolves.toBe(0);

			expect(getDeleteCommands(s3)).toHaveLength(0);
			expect(prisma.$transaction).not.toHaveBeenCalled();
			DELEGATES_IN_DELETION_ORDER.forEach((delegate) => expect(prisma[delegate].deleteMany).not.toHaveBeenCalled());
			expect(logLines).toContain(`Database: ${DATABASE_NAME} on db.example.net:5432`);
			expect(logLines).toContain(`Bucket: ${BUCKET}`);
			expect(logLines).toContain("S3 objects: 2 (150 bytes)");
			TABLES_IN_DELETION_ORDER.forEach((table) => expect(logLines).toContain(`  ${table}: 3`));
		});

		it("execute deletes the database's S3 objects, then every table in one transaction, User last", async () => {
			seedPrisma(prisma, { rowCount: 2, userIds: [USER_ID], s3Keys: [OWN_KEY, OTHER_ENV_KEY] });
			const s3 = createS3Mock({ listedPages: [[{ Key: OWN_KEY, Size: 100 }], [{ Key: ORPHAN_KEY, Size: 50 }, { Key: OTHER_ENV_KEY, Size: 7 }]] });

			await expect(run(s3, ["--execute", "--confirm", DATABASE_NAME])).resolves.toBe(0);

			const deleteCommands = getDeleteCommands(s3);
			expect(deleteCommands).toHaveLength(1);
			expect(deleteCommands[0].input.Bucket).toBe(BUCKET);
			const deletedKeys = deleteCommands[0].input.Delete?.Objects?.map(({ Key }) => Key);
			expect(deletedKeys?.sort()).toEqual([OWN_KEY, ORPHAN_KEY].sort());

			expect(prisma.$transaction).toHaveBeenCalledTimes(1);
			const s3DeleteOrder = s3.send.mock.invocationCallOrder[s3.send.mock.calls.findIndex(([command]) => command instanceof DeleteObjectsCommand)];
			const deleteOrder = DELEGATES_IN_DELETION_ORDER.map((delegate) => {
				expect(prisma[delegate].deleteMany).toHaveBeenCalledTimes(1);
				expect(prisma[delegate].deleteMany).toHaveBeenCalledWith();
				return prisma[delegate].deleteMany.mock.invocationCallOrder[0];
			});
			expect(deleteOrder).toEqual([...deleteOrder].sort((left, right) => left - right));
			expect(s3DeleteOrder).toBeLessThan(deleteOrder[0]);

			expect(logLines).toContain("S3 objects deleted: 2 (150 bytes)");
			expect(logLines).toContain("S3 objects: 0 (0 bytes)");
			TABLES_IN_DELETION_ORDER.forEach((table) => expect(logLines).toContain(`  ${table}: 0`));
		});

		it("stops before the database when an S3 key fails", async () => {
			seedPrisma(prisma, { rowCount: 1, userIds: [USER_ID], s3Keys: [OWN_KEY] });
			const s3 = createS3Mock({ listedPages: [[{ Key: OWN_KEY, Size: 100 }]], deleteErrorsPerBatch: 1 });

			await expect(run(s3, ["--execute", "--confirm", DATABASE_NAME])).resolves.toBe(1);

			expect(getDeleteCommands(s3)).toHaveLength(1);
			expect(prisma.$transaction).not.toHaveBeenCalled();
			DELEGATES_IN_DELETION_ORDER.forEach((delegate) => expect(prisma[delegate].deleteMany).not.toHaveBeenCalled());
			expect(logLines.some((line) => line.includes("failed for 1 of 1"))).toBe(true);
		});

		it("deletes S3 objects in batches of 1000", async () => {
			const keys = Array.from({ length: 2500 }, (_, index) => `pdf/2026-03-04/${USER_ID}/${index}.pdf`);
			seedPrisma(prisma, { rowCount: 1, userIds: [USER_ID], s3Keys: [] });
			const s3 = createS3Mock({ listedPages: [keys.map((key) => ({ Key: key, Size: 1 }))] });

			await expect(run(s3, ["--execute", "--confirm", DATABASE_NAME])).resolves.toBe(0);

			expect(getDeleteCommands(s3).map((command) => command.input.Delete?.Objects?.length)).toEqual([1000, 1000, 500]);
		});

		it("a second run on an empty database deletes nothing and succeeds", async () => {
			seedPrisma(prisma, { rowCount: 0, userIds: [], s3Keys: [] });
			const s3 = createS3Mock({ listedPages: [[{ Key: OTHER_ENV_KEY, Size: 7 }]] });

			await expect(run(s3, ["--execute", "--confirm", DATABASE_NAME])).resolves.toBe(0);

			expect(getDeleteCommands(s3)).toHaveLength(0);
		});

		it("reports a Prisma failure with exit code 1", async () => {
			seedPrisma(prisma, { rowCount: 1, userIds: [USER_ID], s3Keys: [] });
			prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error(`row ${USER_ID}`), { code: "P2003" }));
			const s3 = createS3Mock({ listedPages: [[]] });

			await expect(run(s3, ["--execute", "--confirm", DATABASE_NAME])).resolves.toBe(1);

			expect(logLines.join("\n")).toContain("P2003");
			expect(logLines.join("\n")).not.toContain(USER_ID);
		});

		it("never prints an id, email, key or credential", async () => {
			seedPrisma(prisma, { rowCount: 1, userIds: [USER_ID, OTHER_DB_USER_ID], s3Keys: [OWN_KEY] });
			prisma.user.findFirst.mockResolvedValue({ id: USER_ID, email: USER_EMAIL });
			const s3 = createS3Mock({ listedPages: [[{ Key: OWN_KEY, Size: 100 }, { Key: ORPHAN_KEY, Size: 50 }, { Key: OTHER_ENV_KEY, Size: 7 }]] });

			await run(s3, []);
			await run(s3, ["--execute", "--confirm", DATABASE_NAME]);

			const output = logLines.join("\n");
			[USER_ID, OTHER_DB_USER_ID, USER_EMAIL, OWN_KEY, ORPHAN_KEY, OTHER_ENV_KEY, "db_user", "s3cr3t-pass", "pdf/"]
				.forEach((secret) => expect(output).not.toContain(secret));
		});
	});
});
