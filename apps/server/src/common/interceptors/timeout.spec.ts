import { CallHandler, ExecutionContext, RequestTimeoutException } from "@nestjs/common";
import { NEVER, Observable, of, throwError, timer } from "rxjs";
import { map } from "rxjs/operators";

import { TimeoutInterceptor } from "./timeout";

const TWO_MINUTES_MS = 120_000;

type Outcome = {
    readonly error?: unknown;
    readonly values: Array<unknown>;
};

const subscribeAndRecord = (observable: Observable<unknown>): Outcome => {
    const outcome: { error?: unknown; values: Array<unknown> } = { values: [] };
    observable.subscribe({
        next: (value) => outcome.values.push(value),
        error: (error: unknown) => { outcome.error = error; },
    });

    return (outcome);
};

describe("TimeoutInterceptor", () => {
    const interceptor = new TimeoutInterceptor();
    const context = {} as ExecutionContext;
    const handlerReturning = (observable: Observable<unknown>): CallHandler => ({ handle: () => observable });

    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it("passes through a response produced in time", () => {
        const outcome = subscribeAndRecord(interceptor.intercept(context, handlerReturning(of("ok"))));

        expect(outcome).toEqual({ values: ["ok"] });
    });

    it("lets a slow handler finish just before the 2-minute limit", () => {
        const slow = timer(TWO_MINUTES_MS - 1).pipe(map(() => "late but fine"));

        const outcome = subscribeAndRecord(interceptor.intercept(context, handlerReturning(slow)));
        jest.advanceTimersByTime(TWO_MINUTES_MS - 1);

        expect(outcome).toEqual({ values: ["late but fine"] });
    });

    it("fails with RequestTimeoutException after 2 minutes without a response", () => {
        const outcome = subscribeAndRecord(interceptor.intercept(context, handlerReturning(NEVER)));

        jest.advanceTimersByTime(TWO_MINUTES_MS - 1);
        expect(outcome.error).toBeUndefined();

        jest.advanceTimersByTime(1);
        expect(outcome.error).toBeInstanceOf(RequestTimeoutException);
    });

    it("rethrows other errors untouched", () => {
        const failure = new Error("database down");

        const outcome = subscribeAndRecord(interceptor.intercept(context, handlerReturning(throwError(() => failure))));

        expect(outcome.error).toBe(failure);
    });
});
