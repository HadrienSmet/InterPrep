import * as fs from "fs";
import Redis from "ioredis";
import { join } from "path";

import { PrismaService } from "../prisma";

import { DEFAULT_VERSION, HEALTH_CHECK_TIMEOUT_MS, HealthService } from "./health.service";

type PrismaHealthMock = {
	readonly $queryRaw: jest.Mock<Promise<unknown>>;
};
type RedisHealthMock = {
	readonly ping: jest.Mock<Promise<string>>;
};

describe("HealthService", () => {
	let prismaMock: PrismaHealthMock;
	let redisMock: RedisHealthMock;
	let readFileSyncSpy: jest.SpyInstance;
	const originalAppVersion = process.env.APP_VERSION;

	const createService = (): HealthService => new HealthService(prismaMock as unknown as PrismaService, redisMock as unknown as Redis);

	beforeEach(() => {
		prismaMock = { $queryRaw: jest.fn().mockResolvedValue([{ "?column?": 1 }]) };
		redisMock = { ping: jest.fn().mockResolvedValue("PONG") };
		delete process.env.APP_VERSION;
		readFileSyncSpy = jest.spyOn(fs, "readFileSync").mockImplementation(() => {
			throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
		});
	});

	afterEach(() => {
		jest.useRealTimers();
		readFileSyncSpy.mockRestore();
		if (originalAppVersion === undefined) {
			delete process.env.APP_VERSION;
		} else {
			process.env.APP_VERSION = originalAppVersion;
		}
	});

	describe("check", () => {
		it("is ok when the database and Redis both answer", async () => {
			await expect(createService().check()).resolves.toEqual({ ok: true });

			expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
			expect(redisMock.ping).toHaveBeenCalledTimes(1);
		});

		it("is not ok when the database query rejects", async () => {
			prismaMock.$queryRaw.mockRejectedValue(new Error("Can't reach database server at db.internal:5432"));

			await expect(createService().check()).resolves.toEqual({ ok: false });
		});

		it("is not ok when the Redis ping rejects", async () => {
			redisMock.ping.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:6379"));

			await expect(createService().check()).resolves.toEqual({ ok: false });
		});

		it("is not ok when a check throws synchronously", async () => {
			redisMock.ping.mockImplementation(() => {
				throw new Error("Connection is closed.");
			});

			await expect(createService().check()).resolves.toEqual({ ok: false });
		});

		it("is not ok when a check does not answer within the timeout", async () => {
			jest.useFakeTimers();
			redisMock.ping.mockReturnValue(new Promise<string>(() => undefined));
			const service = createService();

			let result: unknown = null;
			const pendingCheck = service.check().then((checkResult) => {
				result = checkResult;
			});

			await jest.advanceTimersByTimeAsync(HEALTH_CHECK_TIMEOUT_MS - 1);
			expect(result).toBeNull();

			await jest.advanceTimersByTimeAsync(1);
			await pendingCheck;
			expect(result).toEqual({ ok: false });
		});

		it("clears its timers when the checks answer in time", async () => {
			jest.useFakeTimers();

			await expect(createService().check()).resolves.toEqual({ ok: true });

			expect(jest.getTimerCount()).toBe(0);
		});
	});

	describe("version", () => {
		it("uses APP_VERSION (trimmed) when it is set", () => {
			process.env.APP_VERSION = "  abc123\n";

			expect(createService().version).toBe("abc123");
			expect(readFileSyncSpy).not.toHaveBeenCalled();
		});

		it("falls back to the trimmed content of version.txt in the working directory", () => {
			readFileSyncSpy.mockReturnValue("def456\r\n");

			expect(createService().version).toBe("def456");
			expect(readFileSyncSpy).toHaveBeenCalledWith(join(process.cwd(), "version.txt"), "utf8");
		});

		it("ignores an empty APP_VERSION", () => {
			process.env.APP_VERSION = "  ";
			readFileSyncSpy.mockReturnValue("def456");

			expect(createService().version).toBe("def456");
		});

		it(`falls back to "${DEFAULT_VERSION}" when neither APP_VERSION nor version.txt exist`, () => {
			expect(createService().version).toBe(DEFAULT_VERSION);
		});

		it(`falls back to "${DEFAULT_VERSION}" when version.txt is empty`, () => {
			readFileSyncSpy.mockReturnValue("\n");

			expect(createService().version).toBe(DEFAULT_VERSION);
		});

		it("is resolved once, at construction", () => {
			process.env.APP_VERSION = "first";
			const service = createService();
			process.env.APP_VERSION = "second";

			expect(service.version).toBe("first");
		});
	});
});
