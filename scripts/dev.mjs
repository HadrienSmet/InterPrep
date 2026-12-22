// Starts the API (start:dev) and the web dev server together on this checkout's ports (.worktree.env, written by
// `pnpm wt:setup`), with prefixed output. Ctrl+C stops both. Usage: node scripts/dev.mjs
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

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
	const worktreeEnv = join(ROOT, ".worktree.env");
	if (existsSync(worktreeEnv)) {
		process.loadEnvFile(worktreeEnv);
	} else {
		console.warn("No .worktree.env: using the default ports. Run `pnpm wt:setup` first to get this checkout's own ports and services.");
	}
	const apiPort = Number(process.env.API_PORT) || 3000;
	const webPort = Number(process.env.WEB_PORT) || 5173;

	await assertPortFree(apiPort, "API");
	await assertPortFree(webPort, "Web");

	const processes = [
		{ prefix: "[api]", command: "pnpm --filter app-server run start:dev", env: { PORT: String(apiPort) } },
		{ prefix: "[web]", command: "pnpm --filter web run dev", env: { WEB_PORT: String(webPort) } },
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

	console.log(`API http://localhost:${apiPort}  |  Web http://localhost:${webPort}  |  Ctrl+C stops both`);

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
