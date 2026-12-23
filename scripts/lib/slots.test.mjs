import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { SLOT_COUNT, allocateSlot, findSlot, normalizePath, readRegistry, releaseSlot } from "./slots.mjs";

describe("slot registry", () => {
	let root;
	let registry;
	let warnings;
	const warn = (message) => {
		warnings.push(message);
	};
	const worktree = (name) => {
		const path = join(root, name);
		mkdirSync(path, { recursive: true });
		return path;
	};

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "interprep-slots-"));
		registry = join(root, "git", "interprep-slots.json");
		warnings = [];
	});
	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it("allocates the first free slot, starting at 0", () => {
		assert.equal(allocateSlot(registry, worktree("a"), warn), 0);
		assert.equal(allocateSlot(registry, worktree("b"), warn), 1);
		assert.equal(findSlot(registry, join(root, "b"), warn), 1);
	});

	it("gives the same slot to the same path (idempotent, path spelling ignored)", () => {
		const path = worktree("a");
		assert.equal(allocateSlot(registry, path, warn), 0);
		assert.equal(allocateSlot(registry, `${path}/`, warn), 0);
		assert.equal(Object.keys(readRegistry(registry, warn)).length, 1);
		assert.equal(normalizePath(`${path}/`), normalizePath(path));
	});

	it("reuses a released slot", () => {
		const a = worktree("a");
		allocateSlot(registry, a, warn);
		allocateSlot(registry, worktree("b"), warn);
		assert.equal(releaseSlot(registry, a, warn), 0);
		assert.equal(findSlot(registry, a, warn), null);
		assert.equal(allocateSlot(registry, worktree("c"), warn), 0);
	});

	it("returns null when releasing a worktree without slot", () => {
		assert.equal(releaseSlot(registry, worktree("a"), warn), null);
	});

	it("fails when all slots are taken by existing worktrees", () => {
		for (let index = 0; index < SLOT_COUNT; index++) {
			allocateSlot(registry, worktree(`w${index}`), warn);
		}
		assert.throws(() => {
			allocateSlot(registry, worktree("extra"), warn);
		}, /All 16 slots are taken/);
	});

	it("reclaims the slot of a deleted worktree when full", () => {
		for (let index = 0; index < SLOT_COUNT; index++) {
			allocateSlot(registry, worktree(`w${index}`), warn);
		}
		rmSync(join(root, "w5"), { recursive: true });
		assert.equal(allocateSlot(registry, worktree("extra"), warn), 5);
		assert.match(warnings.join("\n"), /Reclaiming slot 5/);
	});

	it("treats a missing file as empty", () => {
		assert.deepEqual(readRegistry(registry, warn), {});
		assert.equal(findSlot(registry, worktree("a"), warn), null);
		assert.deepEqual(warnings, []);
	});

	it("treats a corrupt file as empty with a warning, and repairs it", () => {
		mkdirSync(join(root, "git"), { recursive: true });
		writeFileSync(registry, "{ not json");
		assert.equal(allocateSlot(registry, worktree("a"), warn), 0);
		assert.match(warnings[0], /unreadable/);
		assert.deepEqual(Object.values(JSON.parse(readFileSync(registry, "utf8")).slots), [0]);
	});

	it("ignores out-of-range entries", () => {
		mkdirSync(join(root, "git"), { recursive: true });
		writeFileSync(registry, JSON.stringify({ slots: { "/x": 99, "/y": "1", "/z": 2 } }));
		assert.deepEqual(readRegistry(registry, warn), { "/z": 2 });
	});
});
