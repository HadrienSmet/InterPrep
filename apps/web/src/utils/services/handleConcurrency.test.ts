import { describe, expect, it } from "vitest";

import { handleServicesConcurrency } from "./handleConcurrency";

type Deferred = {
    readonly promise: Promise<string>;
    readonly resolve: (value: string) => void;
    readonly reject: (reason: Error) => void;
};
const createDeferred = (): Deferred => {
    let resolve!: (value: string) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<string>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });

    return ({ promise, resolve, reject });
};
const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("handleServicesConcurrency", () => {
    it("never runs more tasks at once than the limit", async () => {
        const limit = handleServicesConcurrency(2);
        const deferreds = [createDeferred(), createDeferred(), createDeferred(), createDeferred()];
        const started: Array<number> = [];

        const results = deferreds.map((deferred, index) => limit(() => {
            started.push(index);
            return (deferred.promise);
        }));
        await flushMicrotasks();

        expect(started).toEqual([0, 1]);

        deferreds[0].resolve("a");
        await flushMicrotasks();

        expect(started).toEqual([0, 1, 2]);

        deferreds.slice(1).forEach((deferred) => deferred.resolve("b"));
        await Promise.all(results);
        expect(started).toEqual([0, 1, 2, 3]);
    });

    it("resolves each call with its own task result", async () => {
        const limit = handleServicesConcurrency(1);

        const results = await Promise.all([limit(async () => 1), limit(async () => "two")]);

        expect(results).toEqual([1, "two"]);
    });

    it("propagates a task failure and frees its slot for queued tasks", async () => {
        const limit = handleServicesConcurrency(1);
        const failing = createDeferred();

        const failed = limit(() => failing.promise);
        const queued = limit(async () => "ran after failure");
        failing.reject(new Error("network down"));

        await expect(failed).rejects.toThrow("network down");
        await expect(queued).resolves.toBe("ran after failure");
    });
});
