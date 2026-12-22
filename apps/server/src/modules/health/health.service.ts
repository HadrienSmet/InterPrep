import { Inject, Injectable } from "@nestjs/common";
import { readFileSync } from "fs";
import Redis from "ioredis";
import { join } from "path";

import { PrismaService } from "../prisma";

export const HEALTH_CHECK_TIMEOUT_MS = 2000;
export const DEFAULT_VERSION = "dev";
const VERSION_FILE_NAME = "version.txt";

export type HealthCheckResult = {
	readonly ok: boolean;
};

const readVersionFile = (): string | null => {
	try {
		return readFileSync(join(process.cwd(), VERSION_FILE_NAME), "utf8").trim() || null;
	} catch (_error) {
		return null;
	}
};

const resolveVersion = (): string => {
	return process.env.APP_VERSION?.trim() || readVersionFile() || DEFAULT_VERSION;
};

// An unreachable Redis keeps ioredis commands queued (offline queue) instead of failing: the timeout bounds every check
const runWithTimeout = async (runCheck: () => Promise<unknown>): Promise<void> => {
	let timeoutHandle: NodeJS.Timeout | undefined;
	const timeout = new Promise<never>((_resolve, reject) => {
		timeoutHandle = setTimeout(() => reject(new Error("health_check_timeout")), HEALTH_CHECK_TIMEOUT_MS);
	});

	try {
		await Promise.race([Promise.resolve().then(runCheck), timeout]);
	} finally {
		clearTimeout(timeoutHandle);
	}
};

@Injectable()
export class HealthService {
	readonly version: string;

	constructor(
		private readonly prisma: PrismaService,
		@Inject("REDIS") private readonly redis: Redis,
	) {
		this.version = resolveVersion();
	}

	/** Never throws and never exposes why a dependency failed: the result is public */
	async check(): Promise<HealthCheckResult> {
		const results = await Promise.allSettled([runWithTimeout(() => this.prisma.$queryRaw`SELECT 1`), runWithTimeout(() => this.redis.ping())]);

		return { ok: results.every((result) => result.status === "fulfilled") };
	}
}
