import { sleep } from "./dev";
import { retryAsync, retryOnP1017 } from "./retry";

// Stub the backoff so retryAsync tests run instantly and can assert the delays it asks for
jest.mock("./dev", () => ({ sleep: jest.fn().mockResolvedValue(undefined) }));

const prismaError = (code: string): Error => Object.assign(new Error(`Prisma error ${code}`), { code });

describe("retryAsync", () => {
    const sleepMock = jest.mocked(sleep);

    beforeEach(() => {
        sleepMock.mockClear();
    });

    it("returns the result without retrying when the first attempt succeeds", async () => {
        const operation = jest.fn().mockResolvedValue("ok");

        await expect(retryAsync(operation)).resolves.toBe("ok");
        expect(operation).toHaveBeenCalledTimes(1);
        expect(sleepMock).not.toHaveBeenCalled();
    });

    it.each(["P2024", "P1001", "P1008", "P1009", "P1017", "P2037"])("retries the transient Prisma error %s", async (code) => {
        const operation = jest.fn().mockRejectedValueOnce(prismaError(code)).mockResolvedValue("ok");

        await expect(retryAsync(operation)).resolves.toBe("ok");
        expect(operation).toHaveBeenCalledTimes(2);
    });

    it.each(["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "socket hang up"])("retries network errors whose message mentions %p", async (message) => {
        const operation = jest.fn().mockRejectedValueOnce(new Error(`request failed: ${message}`)).mockResolvedValue("ok");

        await expect(retryAsync(operation)).resolves.toBe("ok");
    });

    it("rethrows a non-retryable error immediately", async () => {
        const uniqueViolation = prismaError("P2002");
        const operation = jest.fn().mockRejectedValue(uniqueViolation);

        await expect(retryAsync(operation)).rejects.toBe(uniqueViolation);
        expect(operation).toHaveBeenCalledTimes(1);
    });

    it("gives up after maxAttempts and rethrows the last error", async () => {
        const operation = jest.fn().mockRejectedValue(prismaError("P1001"));

        await expect(retryAsync(operation, { maxAttempts: 3 })).rejects.toMatchObject({ code: "P1001" });
        expect(operation).toHaveBeenCalledTimes(3);
    });

    it("makes 5 attempts by default", async () => {
        const operation = jest.fn().mockRejectedValue(prismaError("P1001"));

        await expect(retryAsync(operation)).rejects.toBeDefined();
        expect(operation).toHaveBeenCalledTimes(5);
    });

    it("backs off exponentially up to maxDelayMs when jitter is disabled", async () => {
        const operation = jest.fn().mockRejectedValue(prismaError("P1001"));

        await expect(retryAsync(operation, { jitter: false, maxAttempts: 6, initialDelayMs: 100, factor: 2, maxDelayMs: 500 })).rejects.toBeDefined();
        expect(sleepMock.mock.calls.map(([delay]) => delay)).toEqual([100, 200, 400, 500, 500]);
    });

    it("keeps jittered delays between 1x and 2x the base delay", async () => {
        const randomSpy = jest.spyOn(Math, "random").mockReturnValue(0.5);
        try {
            const operation = jest.fn().mockRejectedValueOnce(prismaError("P1001")).mockResolvedValue("ok");

            await retryAsync(operation, { initialDelayMs: 100 });

            expect(sleepMock).toHaveBeenCalledWith(150);
        } finally {
            randomSpy.mockRestore();
        }
    });

    it("reports each retry through onRetry", async () => {
        const onRetry = jest.fn();
        const failure = prismaError("P1017");
        const operation = jest.fn().mockRejectedValueOnce(failure).mockResolvedValue("ok");

        await retryAsync(operation, { jitter: false, onRetry });

        expect(onRetry).toHaveBeenCalledWith(failure, 1, 100);
    });
});

describe("retryOnP1017", () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it("retries a closed-connection error (P1017) and returns the result", async () => {
        const operation = jest.fn().mockRejectedValueOnce(prismaError("P1017")).mockResolvedValue("ok");

        const pending = retryOnP1017(operation);
        await jest.runAllTimersAsync();

        await expect(pending).resolves.toBe("ok");
        expect(operation).toHaveBeenCalledTimes(2);
    });

    it("makes 1 + retries attempts before rethrowing", async () => {
        const operation = jest.fn().mockRejectedValue(prismaError("P1017"));

        const pending = retryOnP1017(operation, 2);
        const assertion = expect(pending).rejects.toMatchObject({ code: "P1017" });
        await jest.runAllTimersAsync();

        await assertion;
        expect(operation).toHaveBeenCalledTimes(3);
    });

    it("waits 200 ms, then 400 ms between attempts", async () => {
        const operation = jest.fn().mockRejectedValueOnce(prismaError("P1017")).mockRejectedValueOnce(prismaError("P1017")).mockResolvedValue("ok");

        const pending = retryOnP1017(operation);
        await jest.advanceTimersByTimeAsync(199);
        expect(operation).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(operation).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(400);

        await expect(pending).resolves.toBe("ok");
        expect(operation).toHaveBeenCalledTimes(3);
    });

    it("rethrows any other error immediately", async () => {
        const failure = prismaError("P1001");
        const operation = jest.fn().mockRejectedValue(failure);

        await expect(retryOnP1017(operation)).rejects.toBe(failure);
        expect(operation).toHaveBeenCalledTimes(1);
    });
});
