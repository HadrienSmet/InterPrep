// Starts the API (start:dev) and the web dev server together on this checkout's ports (.worktree.env, written by
// `pnpm wt:setup`), with prefixed output. Ctrl+C stops both. Usage: node scripts/dev.mjs [--target dev|staging|prod]
//   dev (default): local API on the local stack.
//   staging / prod: no local API; the web dev server proxies /remote-api to the deployed API (apps/web/vite.config.ts),
//   so the local front end works on that environment's data without any secret on disk.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const REMOTE_TARGETS = {
	staging: "https://dev.interpreter-app.eu",
	prod: "https://api.interpreter-app.eu",
};
// The buckets' CORS rules allow only this local origin (staging bucket; the production bucket allows none), so the
// remote targets always serve the web app on this port, whatever the checkout's slot
const REMOTE_WEB_PORT = 5173;

const parseTarget = (args) => {
	if (args.length === 0) {
		return "dev";
	}
	if (args.length === 2 && args[0] === "--target" && ["dev", "staging", "prod"].includes(args[1])) {
		return args[1];
	}
	throw new Error("Usage: node scripts/dev.mjs [--target dev|staging|prod]");
};

const confirmProd = async () => {
	console.log("\x1b[31mThe local web app will work on PRODUCTION data (real accounts). File uploads and downloads "
		+ "are refused by the production bucket from localhost.\x1b[0m");
	const prompt = createInterface({ input: process.stdin, output: process.stdout });
	const answer = await prompt.question("Type 'prod' to continue: ");
	prompt.close();
	if (answer.trim() !== "prod") {
		throw new Error("Cancelled.");
	}
};

// On Windows servers on 127.0.0.1, [::1], 0.0.0.0 and [::] can share a port without any error (Vite listens on [::1],
// Nest on 0.0.0.0), and the browser may then reach the wrong one: the port must be free on all four addresses.
const isFree = (port, host) => {
	return new Promise((resolve) => {
		const server = createServer();
		server.once("error", (error) => {
			// No IPv6 on this machine: nothing can listen there either
			resolve(error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT");
		});
		server.listen({ port, host, exclusive: true }, () => {
			server.close(() => {
				resolve(true);
			});
		});
	});
};

const assertPortFree = async (port, name) => {
	for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"]) {
		if (!(await isFree(port, host))) {
			throw new Error(`${name} port ${port} is already in use on ${host} (another checkout or app?). `
				+ "Stop it, or run `pnpm wt:setup` in this checkout to get its own ports.");
		}
	}
};

const prefixLines = (prefix, stream, target) => {
	let pending = "";
	stream.setEncoding("utf8");
	stream.on("data", (chunk) => {
		const lines = (pending + chunk).split(/\r?\n/);
		pending = lines.pop();
		for (const line of lines) {
			target.write(`${prefix} ${line}\n`);
		}
	});
	stream.on("end", () => {
		if (pending) {
			target.write(`${prefix} ${pending}\n`);
		}
	});
};

const stopTree = (child) => {
	if (child.exitCode !== null || child.killed) {
		return;
	}
	if (process.platform === "win32") {
		// shell: true spawns cmd.exe: killing it alone would leave nest / vite running
		spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
	} else {
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {
			child.kill("SIGTERM");
		}
	}
};

const main = async () => {
	const target = parseTarget(process.argv.slice(2));
	if (target === "prod") {
		await confirmProd();
	}
	const worktreeEnv = join(ROOT, ".worktree.env");
	if (existsSync(worktreeEnv)) {
		process.loadEnvFile(worktreeEnv);
	} else {
		console.warn("No .worktree.env: using the default ports. Run `pnpm wt:setup` first to get this checkout's own ports and services.");
	}
	const remoteApi = REMOTE_TARGETS[target];
	const apiPort = Number(process.env.API_PORT) || 3000;
	const webPort = remoteApi ? REMOTE_WEB_PORT : (Number(process.env.WEB_PORT) || 5173);

	if (!remoteApi) {
		await assertPortFree(apiPort, "API");
	}
	await assertPortFree(webPort, "Web");

	// Variables already set win over apps/web/.env in Vite
	const webEnv = remoteApi
		? { WEB_PORT: String(webPort), VITE_API_URL: "/remote-api", REMOTE_API_URL: remoteApi }
		: { WEB_PORT: String(webPort) };
	const apiProcess = { prefix: "[api]", command: "pnpm --filter app-server run start:dev", env: { PORT: String(apiPort) } };
	const processes = [
		...(remoteApi ? [] : [apiProcess]),
		{ prefix: "[web]", command: "pnpm --filter web run dev", env: webEnv },
	].map(({ prefix, command, env }) => {
		const child = spawn(command, {
			cwd: ROOT,
			env: { ...process.env, ...env, FORCE_COLOR: "1" },
			shell: true,
			detached: process.platform !== "win32",
			stdio: ["ignore", "pipe", "pipe"],
		});
		prefixLines(prefix, child.stdout, process.stdout);
		prefixLines(prefix, child.stderr, process.stderr);
		return { prefix, child };
	});

	console.log(remoteApi
		? `Target ${target.toUpperCase()}: API ${remoteApi} (proxied)  |  Web http://localhost:${webPort}  |  Ctrl+C stops it`
		: `Target DEV: API http://localhost:${apiPort}  |  Web http://localhost:${webPort}  |  Ctrl+C stops both`);

	let stopping = false;
	const stopAll = (code) => {
		if (stopping) {
			return;
		}
		stopping = true;
		for (const { child } of processes) {
			stopTree(child);
		}
		process.exitCode = code;
	};
	for (const { prefix, child } of processes) {
		child.on("exit", (code) => {
			if (!stopping) {
				console.error(`${prefix} exited (${code ?? "signal"}): stopping the other process.`);
			}
			stopAll(code ?? 1);
		});
	}
	process.on("SIGINT", () => {
		stopAll(0);
	});
	process.on("SIGTERM", () => {
		stopAll(0);
	});
};

main().catch((error) => {
	console.error(error.message);
	process.exit(1);
});
