/**
 * One-off wipe of EVERY table of the target database (every User row included) and of the S3 objects that belong to it.
 * Dry run by default: nothing is written unless `--execute --confirm <database name>` is given, and the name must be the
 * one parsed from DATABASE_URL.
 *
 * Usage (from the repo root, with DATABASE_URL, S3_BUCKET, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY [S3_ENDPOINT] of the
 * target environment exported in the shell, never written in a file of the repo):
 *   pnpm --filter app-server exec ts-node --transpile-only src/scripts/wipe-database.ts                                     # dry run
 *   pnpm --filter app-server exec ts-node --transpile-only src/scripts/wipe-database.ts --execute --confirm <database name>
 *
 * The dev bucket is shared by staging and local development: only keys shaped `pdf/<date>/<userId>/<file>` whose user
 * segment is a User row of the target database are deleted, never any other key. S3 objects are deleted first; if any
 * deletion fails the database is left untouched, so a re-run recomputes the same keys. Output is limited to the database
 * name / host, the bucket name, counts and byte totals (privacy: never ids, emails, keys or any value).
 */
import { PrismaClient, Prisma } from "@prisma/client";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";

const S3_DELETE_BATCH_SIZE = 1000;
const PDF_PREFIX = "pdf/";
const TRANSACTION_TIMEOUT_MS = 5 * 60 * 1000;

// Foreign-key order: children first, User last
export const TABLES_IN_DELETION_ORDER = [
	"VocabularyOccurrence",
	"PreparationVocabularyTerm",
	"WorkspaceVocabularyTerm",
	"VocabularyTerm",
	"PdfFile",
	"Preparation",
	"Workspace",
	"ColorSwatch",
	"ColorPanel",
	"User",
] as const;

export type TableName = (typeof TABLES_IN_DELETION_ORDER)[number];
export type TableCounts = Readonly<Record<TableName, number>>;

export type WipeArgs =
	| { readonly mode: "dry-run"; }
	| { readonly mode: "execute"; readonly confirm: string; };

export type DatabaseTarget = {
	readonly name: string;
	readonly host: string;
};

export type WipePlan = {
	readonly tableCounts: TableCounts;
	readonly objectKeys: ReadonlyArray<string>;
	readonly objectBytes: number;
};

export type WipeDependencies = {
	readonly prisma: PrismaClient;
	readonly s3: S3Client;
	readonly bucket: string | undefined;
	readonly argv: ReadonlyArray<string>;
	readonly databaseUrl: string | undefined;
	readonly log: (line: string) => void;
};

type PrismaReader = Pick<Prisma.TransactionClient,
	| "vocabularyOccurrence"
	| "preparationVocabularyTerm"
	| "workspaceVocabularyTerm"
	| "vocabularyTerm"
	| "pdfFile"
	| "preparation"
	| "workspace"
	| "colorSwatch"
	| "colorPanel"
	| "user"
>;

/** No argument = dry run; `--execute --confirm <name>` = execute. Anything else is refused. */
export const parseArgs = (argv: ReadonlyArray<string>): WipeArgs => {
	let isExecute = false;
	let confirm: string | undefined;

	for (let index = 0; index < argv.length; index++) {
		const argument = argv[index];

		if (argument === "--execute") {
			isExecute = true;
		} else if (argument === "--confirm") {
			const value = argv[index + 1];
			if (value === undefined || value === "" || value.startsWith("--")) {
				throw new Error("--confirm requires the database name");
			}
			confirm = value;
			index++;
		} else {
			throw new Error("Unknown argument (usage: [--execute --confirm <database name>])");
		}
	}

	if (isExecute && confirm === undefined) {
		throw new Error("--execute requires --confirm <database name>");
	}
	if (!isExecute && confirm !== undefined) {
		throw new Error("--confirm is only valid with --execute");
	}

	return (isExecute ? { mode: "execute", confirm: confirm! } : { mode: "dry-run" });
};

/** Database name and host only: the user and password of DATABASE_URL are never read out of it */
export const parseDatabaseTarget = (databaseUrl: string | undefined): DatabaseTarget => {
	if (!databaseUrl) {
		throw new Error("DATABASE_URL is not set");
	}

	let url: URL;
	try {
		url = new URL(databaseUrl);
	} catch (_error) {
		// The message never echoes the value: it holds credentials
		throw new Error("DATABASE_URL is not a valid URL");
	}

	if (url.host === "") {
		throw new Error("DATABASE_URL has no host");
	}
	const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
	if (name === "" || name.includes("/")) {
		throw new Error("DATABASE_URL has no database name");
	}

	return ({ name, host: url.host });
};

/** Only `pdf/<date>/<userId>/<file>` (exactly four non-empty segments) whose user segment is a user of the database */
export const isWipeableKey = (key: string, userIds: ReadonlySet<string>): boolean => {
	const segments = key.split("/");

	return (
		segments.length === 4 &&
		segments[0] === "pdf" &&
		!segments.some((segment) => segment === "" || segment === "." || segment === "..") &&
		userIds.has(segments[2])
	);
};

const countRows = async (client: PrismaReader): Promise<TableCounts> => ({
	VocabularyOccurrence: await client.vocabularyOccurrence.count(),
	PreparationVocabularyTerm: await client.preparationVocabularyTerm.count(),
	WorkspaceVocabularyTerm: await client.workspaceVocabularyTerm.count(),
	VocabularyTerm: await client.vocabularyTerm.count(),
	PdfFile: await client.pdfFile.count(),
	Preparation: await client.preparation.count(),
	Workspace: await client.workspace.count(),
	ColorSwatch: await client.colorSwatch.count(),
	ColorPanel: await client.colorPanel.count(),
	User: await client.user.count(),
});

// Awaited one by one, in TABLES_IN_DELETION_ORDER
const deleteAllRows = async (client: PrismaReader): Promise<TableCounts> => ({
	VocabularyOccurrence: (await client.vocabularyOccurrence.deleteMany()).count,
	PreparationVocabularyTerm: (await client.preparationVocabularyTerm.deleteMany()).count,
	WorkspaceVocabularyTerm: (await client.workspaceVocabularyTerm.deleteMany()).count,
	VocabularyTerm: (await client.vocabularyTerm.deleteMany()).count,
	PdfFile: (await client.pdfFile.deleteMany()).count,
	Preparation: (await client.preparation.deleteMany()).count,
	Workspace: (await client.workspace.deleteMany()).count,
	ColorSwatch: (await client.colorSwatch.deleteMany()).count,
	ColorPanel: (await client.colorPanel.deleteMany()).count,
	User: (await client.user.deleteMany()).count,
});

const listPdfObjects = async (s3: S3Client, bucket: string): Promise<Map<string, number>> => {
	const sizesByKey = new Map<string, number>();
	let continuationToken: string | undefined;

	do {
		const page = await s3.send(new ListObjectsV2Command({
			Bucket: bucket,
			Prefix: PDF_PREFIX,
			ContinuationToken: continuationToken,
		}));

		for (const object of page.Contents ?? []) {
			if (object.Key) {
				sizesByKey.set(object.Key, object.Size ?? 0);
			}
		}

		continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
	} while (continuationToken);

	return (sizesByKey);
};

/**
 * Row counts of every table + S3 keys to delete: the PdfFile.s3Key values and the listed objects under `pdf/`, both
 * filtered by isWipeableKey (s3Key is client-provided: it could name another environment's object in the shared bucket).
 */
export const collectPlan = async (prisma: PrismaClient, s3: S3Client, bucket: string): Promise<WipePlan> => {
	const tableCounts = await countRows(prisma);
	const users = await prisma.user.findMany({ select: { id: true } });
	const files = await prisma.pdfFile.findMany({ select: { s3Key: true } });
	const userIds = new Set(users.map(({ id }) => id));

	const listedSizes = await listPdfObjects(s3, bucket);
	const candidateKeys = [...files.map(({ s3Key }) => s3Key), ...listedSizes.keys()];
	const objectKeys = [...new Set(candidateKeys)].filter((key) => isWipeableKey(key, userIds));
	const objectBytes = objectKeys.reduce((total, key) => total + (listedSizes.get(key) ?? 0), 0);

	return ({ tableCounts, objectKeys, objectBytes });
};

export const formatTableCounts = (tableCounts: TableCounts): Array<string> => (
	TABLES_IN_DELETION_ORDER.map((table) => `  ${table}: ${tableCounts[table]}`)
);

export const formatPlan = (plan: WipePlan): Array<string> => [
	"Rows per table:",
	...formatTableCounts(plan.tableCounts),
	`S3 objects: ${plan.objectKeys.length} (${plan.objectBytes} bytes)`,
];

/** Returns the number of keys that could not be deleted */
const deleteObjects = async (s3: S3Client, bucket: string, keys: ReadonlyArray<string>): Promise<number> => {
	let failedCount = 0;

	for (let start = 0; start < keys.length; start += S3_DELETE_BATCH_SIZE) {
		const batch = keys.slice(start, start + S3_DELETE_BATCH_SIZE);

		try {
			const result = await s3.send(new DeleteObjectsCommand({
				Bucket: bucket,
				Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
			}));
			failedCount += result.Errors?.length ?? 0;
		} catch (_error) {
			// The error is not printed: S3 messages may contain keys
			failedCount += batch.length;
		}
	}

	return (failedCount);
};

/** Error name and code only (e.g. PrismaClientKnownRequestError P1001, AccessDenied): messages may quote values */
export const describeError = (error: unknown): string => {
	if (typeof error !== "object" || error === null) {
		return ("unknown error");
	}
	const name = error instanceof Error ? error.name : "unknown error";
	const code = "code" in error && typeof error.code === "string" ? ` ${error.code}` : "";

	return (`${name}${code}`);
};

/** Returns the process exit code: 0 success / dry run, 1 refusal or failure */
export const runWipe = async (dependencies: WipeDependencies): Promise<number> => {
	const { prisma, s3, bucket, argv, databaseUrl, log } = dependencies;

	let args: WipeArgs;
	let target: DatabaseTarget;
	try {
		args = parseArgs(argv);
		target = parseDatabaseTarget(databaseUrl);
	} catch (error) {
		log(`Refused: ${error instanceof Error ? error.message : "invalid input"}`);
		return (1);
	}

	if (!bucket) {
		log("Refused: S3_BUCKET is not set");
		return (1);
	}

	log(`Database: ${target.name} on ${target.host}`);
	log(`Bucket: ${bucket}`);

	if (args.mode === "execute" && args.confirm !== target.name) {
		log("Refused: --confirm does not match the database name");
		return (1);
	}

	try {
		const plan = await collectPlan(prisma, s3, bucket);

		if (args.mode === "dry-run") {
			log("Dry run: nothing deleted.");
			formatPlan(plan).forEach((line) => log(line));
			return (0);
		}

		const failedCount = await deleteObjects(s3, bucket, plan.objectKeys);
		if (failedCount > 0) {
			log(`S3 deletion failed for ${failedCount} of ${plan.objectKeys.length} objects: database not touched. Re-run the script.`);
			return (1);
		}
		log(`S3 objects deleted: ${plan.objectKeys.length} (${plan.objectBytes} bytes)`);

		const deletedCounts = await prisma.$transaction(
			(transaction) => deleteAllRows(transaction),
			{ timeout: TRANSACTION_TIMEOUT_MS },
		);
		log("Rows deleted:");
		formatTableCounts(deletedCounts).forEach((line) => log(line));

		log("Remaining:");
		formatPlan(await collectPlan(prisma, s3, bucket)).forEach((line) => log(line));
		return (0);
	} catch (error) {
		log(`Failed: the wipe stopped on an error (${describeError(error)}).`);
		return (1);
	}
};

const main = async (): Promise<void> => {
	const region = process.env.S3_REGION;
	const prisma = new PrismaClient();
	const s3 = new S3Client({
		region,
		// Same configuration as PresignService: Scaleway by default, S3_ENDPOINT overrides it
		endpoint: process.env.S3_ENDPOINT || `https://s3.${region}.scw.cloud`,
		forcePathStyle: true,
		credentials: {
			accessKeyId: process.env.S3_ACCESS_KEY!,
			secretAccessKey: process.env.S3_SECRET_KEY!,
		},
	});

	try {
		process.exitCode = await runWipe({
			prisma,
			s3,
			bucket: process.env.S3_BUCKET,
			argv: process.argv.slice(2),
			databaseUrl: process.env.DATABASE_URL,
			log: (line) => console.log(line),
		});
	} finally {
		await prisma.$disconnect();
		s3.destroy();
	}
};

if (require.main === module) {
	main().catch((error: unknown) => {
		console.log(`Failed: ${describeError(error)}`);
		process.exitCode = 1;
	});
}
