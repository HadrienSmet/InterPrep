// Starts the built bundle (`node dist/src/main.js` from .deploy_bundle/server) with the environment it receives, polls
// GET /health until it answers 200 with the expected version, then always stops the server. Exit code 0 / 1.
// Usage: node scripts/smoke-server-bundle.mjs [--env-file <file>]
//   --env-file: loaded if it exists, without overriding variables already set (locally: apps/server/.env)
//   PORT: port of the server (default 3000); EXPECTED_VERSION: default GITHUB_SHA, else `git rev-parse HEAD`
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE = join(ROOT, ".deploy_bundle", "server");
const TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 1_000;
const REQUEST_TIMEOUT_MS = 3_000;
const STOP_GRACE_MS = 5_000;

const fail = (message) => {
	console.error(`smoke: FAILED - ${message}`);
	process.exit(1);
};

const parseEnvFile = (args) => {
	if (args.length === 0) {
		return null;
	}
	if (args.length !== 2 || args[0] !== "--env-file") {
		console.error("Usage: node scripts/smoke-server-bundle.mjs [--env-file <file>]");
		process.exit(2);
	}
	return resolve(ROOT, args[1]);
};

const resolveExpectedVersion = () => {
	if (process.env.EXPECTED_VERSION || process.env.GITHUB_SHA) {
		return process.env.EXPECTED_VERSION || process.env.GITHUB_SHA;
	}
	const { stdout, status } = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
	if (status !== 0) {
		fail("cannot read the expected version (set EXPECTED_VERSION)");
	}
	return stdout.trim();
};

// On Windows servers on 127.0.0.1, [::1], 0.0.0.0 and [::] can share a port without any error: another process
// could answer the health check instead of the bundle
const isFree = (port, host) => {
	return new Promise((resolvePromise) => {
		const server = createServer();
		server.once("error", (error) => {
			resolvePromise(error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT");
		});
		server.listen({ port, host, exclusive: true }, () => {
			server.close(() => {
				resolvePromise(true);
			});
		});
	});
};

const sleep = (ms) => {
	return new Promise((resolvePromise) => {
		setTimeout(resolvePromise, ms);
	});
};

const fetchHealth = async (url) => {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
		const body = await response.json().catch(() => {
			return null;
		});
		return { status: response.status, body };
	} catch {
		return null;
	}
};

const stopServer = async (child) => {
	if (child.exitCode !== null || child.signalCode !== null) {
		return;
	}
	const exited = new Promise((resolvePromise) => {
		child.once("exit", resolvePromise);
	});
	if (process.platform === "win32") {
		// No SIGTERM on Windows: kill the whole process tree
		spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
	} else {
		child.kill("SIGTERM");
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
		}, STOP_GRACE_MS);
		await exited;
		clearTimeout(timer);
		return;
	}
	await exited;
};

const waitForHealth = async (child, url, expectedVersion) => {
	const deadline = Date.now() + TIMEOUT_MS;
	let last = "no answer";
	while (Date.now() < deadline) {
		if (child.exitCode !== null || child.signalCode !== null) {
			return `the server exited early (code ${child.exitCode ?? child.signalCode})`;
		}
		const result = await fetchHealth(url);
		if (result) {
			last = `HTTP ${result.status} ${JSON.stringify(result.body)}`;
			if (result.status === 200 && result.body?.version === expectedVersion) {
				return null;
			}
			if (result.status === 200) {
				return `version "${result.body?.version}" instead of "${expectedVersion}"`;
			}
		}
		await sleep(POLL_INTERVAL_MS);
	}
	return `no healthy answer within ${TIMEOUT_MS / 1000}s (last: ${last})`;
};

const main = async () => {
	const envFile = parseEnvFile(process.argv.slice(2));
	if (envFile && existsSync(envFile)) {
		process.loadEnvFile(envFile);
		console.log(`smoke: loaded ${envFile}`);
	}
	const entry = join(BUNDLE, "dist", "src", "main.js");
	if (!existsSync(entry)) {
		fail(`${entry} not found: run \`bash scripts/build-server-bundle.sh\` first`);
	}

	const port = Number(process.env.PORT ?? 3000);
	for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"]) {
		if (!(await isFree(port, host))) {
			fail(`port ${port} is already in use on ${host}: set PORT to a free port`);
		}
	}
	const expectedVersion = resolveExpectedVersion();
	const url = `http://127.0.0.1:${port}/health`;

	// APP_VERSION would take precedence over the bundle's version.txt, which is what this test checks
	const env = { ...process.env, PORT: String(port) };
	delete env.APP_VERSION;

	console.log(`smoke: starting ${entry} on port ${port}, expecting version ${expectedVersion}`);
	const child = spawn(process.execPath, ["dist/src/main.js"], { cwd: BUNDLE, env, stdio: "inherit" });

	const onSignal = () => {
		stopServer(child).finally(() => {
			process.exit(1);
		});
	};
	process.once("SIGINT", onSignal);
	process.once("SIGTERM", onSignal);

	let error;
	try {
		error = await waitForHealth(child, url, expectedVersion);
	} finally {
		await stopServer(child);
	}
	if (error) {
		fail(error);
	}
	console.log(`smoke: ok - ${url} answered 200 with version ${expectedVersion}`);
};

main().catch((error) => {
	fail(error.message);
});
