import { ExecutionContext } from "@nestjs/common";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants";

import { UserId } from "./user-id.decorator";

type ParamFactory = (data: unknown, ctx: ExecutionContext) => unknown;

/** Nest stores the factory of a custom param decorator in the route args metadata of the decorated method */
const getParamFactory = (): ParamFactory => {
    class TestController {
        handle(@UserId() _userId: string) {}
    }
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, TestController, "handle") as Record<string, { readonly factory: ParamFactory }>;

    return (Object.values(args)[0].factory);
};

const contextWithUser = (user: unknown): ExecutionContext => ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
}) as unknown as ExecutionContext;

describe("@UserId()", () => {
    const factory = getParamFactory();

    it("returns the JWT subject set by the passport strategy", () => {
        expect(factory(undefined, contextWithUser({ sub: "user-1", email: "a@b.c" }))).toBe("user-1");
    });

    it("falls back to user.id when there is no subject", () => {
        expect(factory(undefined, contextWithUser({ id: "user-2" }))).toBe("user-2");
    });

    it("returns undefined when the request is not authenticated", () => {
        expect(factory(undefined, contextWithUser(undefined))).toBeUndefined();
    });
});
