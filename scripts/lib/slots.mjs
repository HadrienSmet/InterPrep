// Slot registry shared by every worktree of the repository: worktree path -> slot number (0..SLOT_COUNT-1).
// It lives in the git common directory so that all worktrees see the same file.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// 16 slots because the shared Redis has 16 databases (one per slot)
export const SLOT_COUNT = 16;

const LOCK_STALE_MS = 30_000;
const LOCK_TIMEOUT_MS = 10_000;

/** Same key for `C:\a\b`, `c:/a/b/` and `C:/a/b` on Windows. */
export const normalizePath = (path) => {
	const normalized = resolve(path).replaceAll("\\", "/").replace(/\/+$/, "");
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
};

/** Reads the registry; a missing file is empty, a corrupt one is treated as empty with a warning. */
export const readRegistry = (registryPath, warn = console.warn) => {
	if (!existsSync(registryPath)) {
		return {};
	}
	try {
		const parsed = JSON.parse(readFileSync(registryPath, "utf8"));
		const slots = parsed?.slots;
		if (!slots || typeof slots !== "object" || Array.isArray(slots)) {
			throw new Error("missing \"slots\" object");
		}
		return Object.fromEntries(Object.entries(slots).filter(([, slot]) => {
			return Number.isInteger(slot) && slot >= 0 && slot < SLOT_COUNT;
		}));
	} catch (error) {
		warn(`Slot registry ${registryPath} is unreadable (${error.message}): treated as empty.`);
		return {};
	}
};

const writeRegistry = (registryPath, slots) => {
	mkdirSync(dirname(registryPath), { recursive: true });
	const temporary = `${registryPath}.${process.pid}.tmp`;
	writeFileSync(temporary, `${JSON.stringify({ slots }, null, "\t")}\n`);
	renameSync(temporary, registryPath);
};

const sleep = (ms) => {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

// Two agents may run wt:setup at the same time: the read-modify-write of the registry is done under a lock file
const withLock = (registryPath, action) => {
	const lockPath = `${registryPath}.lock`;
	mkdirSync(dirname(registryPath), { recursive: true });
	const deadline = Date.now() + LOCK_TIMEOUT_MS;
	for (;;) {
		try {
			writeFileSync(lockPath, String(process.pid), { flag: "wx" });
			break;
		} catch (error) {
			if (error.code !== "EEXIST") {
				throw error;
			}
			if (Date.now() - statSync(lockPath, { throwIfNoEntry: false })?.mtimeMs > LOCK_STALE_MS) {
				rmSync(lockPath, { force: true });
				continue;
			}
			if (Date.now() > deadline) {
				throw new Error(`Slot registry is locked by another process (${lockPath}). Delete the file if no wt:setup / wt:teardown is running.`);
			}
			sleep(100);
		}
	}
	try {
		return action();
	} finally {
		rmSync(lockPath, { force: true });
	}
};

/** Slot of a worktree, or null. */
export const findSlot = (registryPath, worktreePath, warn = console.warn) => {
	return readRegistry(registryPath, warn)[normalizePath(worktreePath)] ?? null;
};

/**
 * Returns the slot of the worktree, allocating the first free one if it has none (idempotent).
 * Entries of worktrees whose folder no longer exists are reclaimed when no slot is free.
 */
export const allocateSlot = (registryPath, worktreePath, warn = console.warn) => {
	return withLock(registryPath, () => {
		const key = normalizePath(worktreePath);
		const slots = readRegistry(registryPath, warn);
		if (key in slots) {
			return slots[key];
		}
		let taken = new Set(Object.values(slots));
		if (taken.size >= SLOT_COUNT) {
			for (const [path, slot] of Object.entries(slots)) {
				if (!existsSync(path)) {
					warn(`Reclaiming slot ${slot} of a worktree that no longer exists: ${path}`);
					delete slots[path];
				}
			}
			taken = new Set(Object.values(slots));
		}
		const free = Array.from({ length: SLOT_COUNT }, (_, slot) => {
			return slot;
		}).find((slot) => {
			return !taken.has(slot);
		});
		if (free === undefined) {
			throw new Error(`All ${SLOT_COUNT} slots are taken (${registryPath}). Run \`pnpm wt:teardown\` in a worktree you no longer use.`);
		}
		slots[key] = free;
		writeRegistry(registryPath, slots);
		return free;
	});
};

/** Frees the slot of the worktree; returns it, or null when it had none. */
export const releaseSlot = (registryPath, worktreePath, warn = console.warn) => {
	return withLock(registryPath, () => {
		const key = normalizePath(worktreePath);
		const slots = readRegistry(registryPath, warn);
		if (!(key in slots)) {
			return null;
		}
		const slot = slots[key];
		delete slots[key];
		writeRegistry(registryPath, slots);
		return slot;
	});
};
