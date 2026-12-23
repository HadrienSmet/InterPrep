// Frees the slot of this checkout: drops its database and bucket, flushes its Redis db, removes the env files written
// by wt:setup and releases the slot. Asks nothing; only touches local, slot-named resources.
// Usage: node scripts/wt-teardown.mjs   (docs/development.md#local-stack-and-worktrees)
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { generatedSlot, slotValues } from "./lib/env.mjs";
import { findSlot, releaseSlot } from "./lib/slots.mjs";
import { assertStackRunning, deleteBucket, dropDatabase, flushRedisDb, registryPath } from "./lib/stack.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const main = async () => {
	if (process.argv.length > 2) {
		console.error("wt:teardown takes no argument.");
		process.exit(2);
	}
	const registry = registryPath(ROOT);
	const slot = findSlot(registry, ROOT);
	if (slot === null) {
		console.log(`No slot allocated to ${ROOT}: nothing to tear down.`);
		return;
	}
	const values = slotValues(slot);
	console.log(`Tearing down slot ${slot} of ${ROOT}`);

	assertStackRunning(ROOT);
	dropDatabase(ROOT, values.database);
	console.log(`  dropped database ${values.database}`);
	console.log(await deleteBucket(ROOT, values.bucket) ? `  deleted bucket ${values.bucket}` : `  bucket ${values.bucket} did not exist`);
	await flushRedisDb(ROOT, values.redisUrl);
	console.log(`  flushed Redis db ${values.redisDb}`);

	// Only files carrying the wt:setup marker are removed: an env file written by hand is never deleted
	for (const relative of [".worktree.env", "apps/server/.env", "apps/web/.env.local"]) {
		const path = join(ROOT, relative);
		if (existsSync(path) && generatedSlot(readFileSync(path, "utf8")) !== null) {
			rmSync(path);
			console.log(`  removed ${relative}`);
		}
	}

	releaseSlot(registry, ROOT);
	console.log(`Slot ${slot} released.`);
};

main().catch((error) => {
	console.error(`\nwt:teardown failed: ${error.message}`);
	process.exit(1);
});
