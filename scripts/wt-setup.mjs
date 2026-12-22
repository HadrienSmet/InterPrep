// Gives this checkout (main or worktree) its own slot of the shared local stack: ports, database, Redis db, bucket and
// env files. Idempotent. Usage: node scripts/wt-setup.mjs [--force]   (docs/development.md#local-stack-and-worktrees)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { assertLocal, parseEnv, planWrite, serverEnv, slotValues, webEnv, worktreeEnv } from "./lib/env.mjs";
import { allocateSlot } from "./lib/slots.mjs";
import { assertStackRunning, createBucket, createDatabase, registryPath, run } from "./lib/stack.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const readIfExists = (path) => {
	return existsSync(path) ? readFileSync(path, "utf8") : null;
};

// A server .env we did not write is kept: it must still only target local services, or `pnpm dev` would use remote ones
const assertKeptServerEnvIsLocal = (content) => {
	const env = parseEnv(content);
	for (const name of ["DATABASE_URL", "REDIS_URL", "S3_ENDPOINT"]) {
		try {
			assertLocal(env[name] ?? "", name);
		} catch (error) {
			throw new Error(`apps/server/.env exists, was not written by wt:setup and ${error.message}\n`
				+ "Move it away (it may hold your own settings) or rerun with --force to replace it with local values.", { cause: error });
		}
	}
};

const main = async () => {
	const args = process.argv.slice(2);
	const unknown = args.filter((arg) => {
		return arg !== "--force";
	});
	if (unknown.length > 0) {
		console.error(`Unknown argument(s): ${unknown.join(" ")}. Usage: pnpm wt:setup [--force]`);
		process.exit(2);
	}
	const force = args.includes("--force");

	const serverEnvPath = join(ROOT, "apps/server/.env");
	const existingServerEnv = readIfExists(serverEnvPath);

	const slot = allocateSlot(registryPath(ROOT), ROOT);
	const values = slotValues(slot);
	console.log(`Slot ${slot} for ${ROOT}`);

	if (existingServerEnv !== null && planWrite(existingServerEnv, slot, force) === "keep-foreign") {
		assertKeptServerEnvIsLocal(existingServerEnv);
	}

	const files = [
		{ path: join(ROOT, ".worktree.env"), content: () => {
			return worktreeEnv(slot);
		} },
		{ path: serverEnvPath, content: () => {
			return serverEnv(slot, readFileSync(join(ROOT, "apps/server/.env.example"), "utf8"));
		} },
		{ path: join(ROOT, "apps/web/.env.local"), content: () => {
			return webEnv(slot, readFileSync(join(ROOT, "apps/web/.env.example"), "utf8"));
		} },
	];
	for (const { path, content } of files) {
		const plan = planWrite(readIfExists(path), slot, force);
		const relative = path.slice(ROOT.length + 1).replaceAll("\\", "/");
		if (plan === "write") {
			writeFileSync(path, content());
			console.log(`  wrote ${relative}`);
		} else if (plan === "keep") {
			console.log(`  kept  ${relative} (already set up for slot ${slot})`);
		} else {
			console.warn(`  kept  ${relative} (not written by wt:setup; --force replaces it)`);
		}
	}

	run("pnpm install --frozen-lockfile", { cwd: ROOT });
	run("pnpm --filter @repo/types build", { cwd: ROOT });
	run("pnpm --filter app-server exec prisma generate", { cwd: ROOT });

	assertStackRunning(ROOT);
	console.log(createDatabase(ROOT, values.database) ? `Created database ${values.database}` : `Database ${values.database} exists`);
	// DATABASE_URL given explicitly (it wins over apps/server/.env): the push can only reach the slot's local database
	run("pnpm --filter app-server exec prisma db push --skip-generate", {
		cwd: ROOT,
		env: { DATABASE_URL: assertLocal(values.databaseUrl, "DATABASE_URL") },
	});
	console.log(await createBucket(ROOT, values.bucket) ? `Created bucket ${values.bucket}` : `Bucket ${values.bucket} exists`);

	console.log([
		"",
		`=== worktree ready (slot ${slot}) ===`,
		`API      http://localhost:${values.apiPort}   (health: http://localhost:${values.apiPort}/health)`,
		`Web      http://localhost:${values.webPort}`,
		`e2e      http://127.0.0.1:${values.e2ePort}   (pnpm verify:e2e)`,
		`Database ${values.database}   Redis db ${values.redisDb}   Bucket ${values.bucket}`,
		"Start API + web: pnpm dev    Free everything: pnpm wt:teardown",
	].join("\n"));
};

main().catch((error) => {
	console.error(`\nwt:setup failed: ${error.message}`);
	process.exit(1);
});
