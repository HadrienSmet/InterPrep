import { sleep } from "./dev";

describe("sleep", () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it("resolves only once the duration has elapsed", async () => {
        let isResolved = false;
        const pending = sleep(2000).then(() => { isResolved = true; });

        await jest.advanceTimersByTimeAsync(1999);
        expect(isResolved).toBe(false);

        await jest.advanceTimersByTimeAsync(1);
        await pending;
        expect(isResolved).toBe(true);
    });
});
