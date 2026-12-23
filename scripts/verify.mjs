// Runs locally exactly what CI runs (CI jobs call `pnpm verify:*`). Usage:
//   node scripts/verify.mjs [--tooling] [--server] [--web] [--e2e] [--bundle] [--all]   (no flag = tooling + server + web)
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SHARED_STEPS = [
	{ label: "types: build", command: "pnpm --filter @repo/types build" },
];

export const GROUPS = {
	tooling: [
		// Unit tests of the repo scripts (slots, env files); Node 22 needs a glob, not a directory
		{ label: "tooling: script tests", command: "node --test \"scripts/lib/*.test.mjs\"" },
	],
	server: [
		{ label: "server: prisma generate", command: "pnpm --filter app-server exec prisma generate" },
		{ label: "server: typecheck", command: "pnpm --filter app-server run typecheck" },
		{ label: "server: lint", command: "pnpm --filter app-server run lint" },
		{ label: "server: unit tests", command: "pnpm --filter app-server run test:cov" },
		{ label: "server: e2e tests", command: "pnpm --filter app-server run test:e2e" },
		{ label: "server: build", command: "pnpm --filter app-server run build" },
	],
	web: [
		{ label: "web: typecheck", command: "pnpm --filter web run tsc" },
		{ label: "web: lint", command: "pnpm --filter web run lint" },
		{ label: "web: unit tests", command: "pnpm --filter web run test:cov" },
		{ label: "web: build", command: "pnpm --filter web run build" },
	],
	e2e: [
		{ label: "e2e: typecheck", command: "pnpm --filter web run tsc:e2e" },
		{ label: "e2e: playwright", command: "pnpm --filter web run test:e2e" },
	],
	bundle: [
		// Needs Postgres (schema applied) and Redis: locally the stack of `pnpm wt:setup`, in CI service containers
		{ label: "bundle: build", command: "bash scripts/build-server-bundle.sh" },
		{ label: "bundle: smoke test", command: "node scripts/smoke-server-bundle.mjs --env-file apps/server/.env" },
	],
};

export const DEFAULT_GROUPS = ["tooling", "server", "web"];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const parseGroups = (args) => {
	if (args.includes("--all")) {
		return Object.keys(GROUPS);
	}
	const unknown = args.filter((arg) => {
		return !arg.startsWith("--") || !(arg.slice(2) in GROUPS);
	});
	if (unknown.length > 0) {
		console.error(`Unknown argument(s): ${unknown.join(" ")}. Expected: ${Object.keys(GROUPS).map((group) => `--${group}`).join(" ")} --all`);
		process.exit(2);
	}
	const selected = args.map((arg) => {
		return arg.slice(2);
	});
	return selected.length > 0
		? Object.keys(GROUPS).filter((group) => {
			return selected.includes(group);
		})
		: DEFAULT_GROUPS;
};

const formatDuration = (ms) => {
	return `${(ms / 1000).toFixed(1)}s`;
};

const printSummary = (results) => {
	console.log("\n=== verify summary ===");
	for (const { label, ok, duration } of results) {
		console.log(`${ok ? "ok    " : "FAILED"}  ${formatDuration(duration).padStart(7)}  ${label}`);
	}
};

const main = () => {
	const groups = parseGroups(process.argv.slice(2));

	// Per-worktree ports and service URLs (see docs/development.md), absent in CI
	const worktreeEnv = join(ROOT, ".worktree.env");
	if (existsSync(worktreeEnv)) {
		process.loadEnvFile(worktreeEnv);
		console.log("Loaded .worktree.env");
	}

	const steps = [
		...SHARED_STEPS,
		...groups.flatMap((group) => {
			return GROUPS[group];
		}),
	];
	const results = [];

	for (const { label, command } of steps) {
		console.log(`\n>>> ${label}: ${command}`);
		const start = Date.now();
		const { status, error } = spawnSync(command, { cwd: ROOT, stdio: "inherit", shell: true });
		const ok = !error && status === 0;
		results.push({ label, ok, duration: Date.now() - start });
		if (!ok) {
			if (error) {
				console.error(error.message);
			}
			printSummary(results);
			process.exit(status || 1);
		}
	}

	printSummary(results);
	console.log(`\nAll ${results.length} steps passed (${groups.join(", ")}).`);
};

main();
