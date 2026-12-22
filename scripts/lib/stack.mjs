// Operations on the shared local stack (docker-compose.yml) used by wt-setup / wt-teardown.
// Every function asserts that its target is local before acting.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { STACK, assertLocal } from "./env.mjs";

// No new dependency: the S3 and Redis clients are those of apps/server (pnpm does not hoist them to the root)
const serverRequire = (root, name) => {
	return createRequire(join(root, "apps/server/package.json"))(name);
};

export const run = (command, { cwd, env, input, capture = false } = {}) => {
	const result = spawnSync(command, {
		cwd,
		env: env ? { ...process.env, ...env } : process.env,
		input,
		shell: true,
		stdio: capture || input !== undefined ? ["pipe", "pipe", "pipe"] : "inherit",
		encoding: "utf8",
	});
	if (result.error || result.status !== 0) {
		const details = capture || input !== undefined ? `\n${result.stderr || result.stdout || ""}`.trimEnd() : "";
		throw new Error(`Command failed (${result.status ?? result.error?.message}): ${command}${details}`);
	}
	return result.stdout ?? "";
};

/** Slot registry in the git directory shared by all worktrees of the repository. */
export const registryPath = (root) => {
	const commonDir = run("git rev-parse --git-common-dir", { cwd: root, capture: true }).trim();
	return join(resolve(root, commonDir), "interprep-slots.json");
};

// Database names come from slotValues only; checked again because they are interpolated into SQL
const assertDatabaseName = (name) => {
	if (!/^interprep_wt\d{1,2}$/.test(name)) {
		throw new Error(`Refusing to manage database "${name}": only interprep_wt<n> databases are managed by these scripts.`);
	}
	return name;
};

const psql = (root, sql) => {
	assertLocal(STACK.postgres, "Postgres");
	return run("docker compose exec -T postgres psql -U interprep -d postgres -v ON_ERROR_STOP=1 -tA", {
		cwd: root,
		input: sql,
	}).trim();
};

export const assertStackRunning = (root) => {
	const services = run("docker compose ps --status running --services", { cwd: root, capture: true })
		.split(/\r?\n/)
		.filter(Boolean);
	const missing = ["postgres", "s3"].filter((service) => {
		return !services.includes(service);
	});
	if (missing.length > 0) {
		throw new Error(`Local stack not running (missing: ${missing.join(", ")}). Start it with \`pnpm stack:up\`.`);
	}
};

/** Creates the database if missing; returns true when it was created. */
export const createDatabase = (root, name) => {
	assertDatabaseName(name);
	if (psql(root, `SELECT 1 FROM pg_database WHERE datname = '${name}';`) === "1") {
		return false;
	}
	psql(root, `CREATE DATABASE ${name};`);
	return true;
};

export const dropDatabase = (root, name) => {
	assertDatabaseName(name);
	psql(root, `DROP DATABASE IF EXISTS ${name} WITH (FORCE);`);
};

const s3Client = (root) => {
	const { S3Client } = serverRequire(root, "@aws-sdk/client-s3");
	return new S3Client({
		region: STACK.s3Region,
		endpoint: assertLocal(STACK.s3Endpoint, "S3 endpoint"),
		forcePathStyle: true,
		credentials: { accessKeyId: STACK.s3AccessKey, secretAccessKey: STACK.s3SecretKey },
	});
};

/** Creates the bucket if missing; returns true when it was created. CORS is global (docker-compose.yml). */
export const createBucket = async (root, bucket) => {
	const { CreateBucketCommand, HeadBucketCommand } = serverRequire(root, "@aws-sdk/client-s3");
	const client = s3Client(root);
	try {
		await client.send(new HeadBucketCommand({ Bucket: bucket }));
		return false;
	} catch (error) {
		if (error?.$metadata?.httpStatusCode !== 404) {
			throw error;
		}
	}
	await client.send(new CreateBucketCommand({ Bucket: bucket }));
	return true;
};

/** Empties and deletes the bucket; returns false when it did not exist. */
export const deleteBucket = async (root, bucket) => {
	const { DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command } = serverRequire(root, "@aws-sdk/client-s3");
	const client = s3Client(root);
	let token;
	try {
		do {
			const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
			const objects = (page.Contents ?? []).map(({ Key }) => {
				return { Key };
			});
			if (objects.length > 0) {
				await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
			}
			token = page.NextContinuationToken;
		} while (token);
		await client.send(new DeleteBucketCommand({ Bucket: bucket }));
		return true;
	} catch (error) {
		if (error?.name === "NoSuchBucket" || error?.$metadata?.httpStatusCode === 404) {
			return false;
		}
		throw error;
	}
};

export const flushRedisDb = async (root, redisUrl) => {
	const Redis = serverRequire(root, "ioredis");
	const client = new Redis(assertLocal(redisUrl, "REDIS_URL"), { lazyConnect: true, maxRetriesPerRequest: 1 });
	try {
		await client.connect();
		await client.flushdb();
	} finally {
		client.disconnect();
	}
};
