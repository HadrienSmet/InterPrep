import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { assertLocal, fillTemplate, generatedSlot, parseEnv, planWrite, serverEnv, slotValues, webEnv, worktreeEnv } from "./env.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const serverTemplate = readFileSync(join(ROOT, "apps/server/.env.example"), "utf8");
const webTemplate = readFileSync(join(ROOT, "apps/web/.env.example"), "utf8");

describe("slot values", () => {
	it("slot 0 keeps the historical default ports", () => {
		assert.deepEqual(slotValues(0), {
			slot: 0,
			apiPort: 3000,
			webPort: 5173,
			e2ePort: 4179,
			database: "interprep_wt0",
			databaseUrl: "postgresql://interprep:interprep@localhost:5432/interprep_wt0",
			redisDb: 0,
			redisUrl: "redis://localhost:6379/0",
			bucket: "interprep-wt0",
		});
	});

	it("slot 3 shifts every port and resource", () => {
		const values = slotValues(3);
		assert.equal(values.apiPort, 3003);
		assert.equal(values.webPort, 5176);
		assert.equal(values.e2ePort, 4182);
		assert.equal(values.databaseUrl, "postgresql://interprep:interprep@localhost:5432/interprep_wt3");
		assert.equal(values.redisUrl, "redis://localhost:6379/3");
		assert.equal(values.bucket, "interprep-wt3");
	});
});

describe("env files", () => {
	it("server .env for slot 3 is filled from the example, with local services only", () => {
		let counter = 0;
		const content = serverEnv(3, serverTemplate, () => {
			counter += 1;
			return `secret-${counter}`;
		});
		const env = parseEnv(content);
		assert.equal(generatedSlot(content), 3);
		assert.equal(env.DATABASE_URL, "postgresql://interprep:interprep@localhost:5432/interprep_wt3");
		assert.equal(env.PORT, "3003");
		assert.equal(env.REDIS_URL, "redis://localhost:6379/3");
		assert.equal(env.CLIENT_URL, "http://localhost:5176");
		assert.equal(env.COOKIE_SECURE, "false");
		assert.equal(env.JWT_SECRET, "secret-1");
		assert.equal(env.JWT_REFRESH_SECRET, "secret-2");
		assert.equal(env.DEEPL_API_KEY, "");
		assert.equal(env.GOOGLE_TRANSLATE_API_KEY, "");
		assert.equal(env.S3_ENDPOINT, "http://localhost:9000");
		assert.equal(env.S3_BUCKET, "interprep-wt3");
		assert.equal(env.AWS_REQUEST_CHECKSUM_CALCULATION, "WHEN_REQUIRED");
		// Template documentation is kept, untouched keys stay commented
		assert.match(content, /# HOST=0\.0\.0\.0/);
		assert.match(content, /DEEPL_BASE_URL=https:\/\/api-free\.deepl\.com/);
	});

	it("server .env for slot 0 gets random 48-byte JWT secrets", () => {
		const env = parseEnv(serverEnv(0, serverTemplate));
		assert.equal(env.PORT, "3000");
		assert.equal(env.CLIENT_URL, "http://localhost:5173");
		assert.equal(Buffer.from(env.JWT_SECRET, "base64url").length, 48);
		assert.notEqual(env.JWT_SECRET, env.JWT_REFRESH_SECRET);
	});

	it("web .env.local and .worktree.env use the slot's ports on localhost", () => {
		const web = parseEnv(webEnv(3, webTemplate));
		assert.equal(web.VITE_API_URL, "http://localhost:3003");
		assert.equal(web.VITE_S3_URL, "http://localhost:9000/interprep-wt3/");
		assert.deepEqual(parseEnv(worktreeEnv(0)), { WT_SLOT: "0", API_PORT: "3000", WEB_PORT: "5173", E2E_PORT: "4179" });
		assert.deepEqual(parseEnv(worktreeEnv(3)), { WT_SLOT: "3", API_PORT: "3003", WEB_PORT: "5176", E2E_PORT: "4182" });
	});

	it("fillTemplate replaces, uncomments and appends keys", () => {
		assert.equal(fillTemplate("# doc\nA=1\n# B=2\r\n", { A: "x", B: "y", C: "z" }), "# doc\nA=x\nB=y\nC=z\n");
	});
});

describe("planWrite", () => {
	it("writes a missing file", () => {
		assert.equal(planWrite(null, 0), "write");
	});

	it("refuses to overwrite a file it did not write", () => {
		assert.equal(planWrite("DATABASE_URL=postgresql://user@db.example.com/prod\n", 0), "keep-foreign");
	});

	it("overwrites any file with force", () => {
		assert.equal(planWrite("DATABASE_URL=postgresql://user@db.example.com/prod\n", 0, true), "write");
		assert.equal(planWrite(worktreeEnv(0), 0, true), "write");
	});

	it("keeps its own file of the same slot and replaces its own file of another slot", () => {
		assert.equal(planWrite(worktreeEnv(2), 2), "keep");
		assert.equal(planWrite(worktreeEnv(2), 5), "write");
	});
});

describe("assertLocal", () => {
	it("accepts localhost and 127.0.0.1", () => {
		assert.doesNotThrow(() => {
			assertLocal("postgresql://interprep:interprep@localhost:5432/interprep_wt0");
			assertLocal("redis://127.0.0.1:6379/3");
			assertLocal("http://localhost:9000");
		});
	});

	for (const url of [
		"postgresql://user:pw@db.example.com:5432/leonor",
		"postgresql://user:pw@postgresql-leonor.alwaysdata.net/leonor_dev",
		"redis://default:pw@redis.example.com:6379",
		"rediss://localhost.example.com:6380/0",
		"https://s3.nl-ams.scw.cloud",
		"http://10.0.0.5:9000",
		"",
	]) {
		it(`rejects ${url || "an empty URL"}`, () => {
			assert.throws(() => {
				assertLocal(url, "TARGET");
			}, /TARGET/);
		});
	}
});
