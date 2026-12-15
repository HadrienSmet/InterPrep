import { createParamDecorator, ExecutionContext } from "@nestjs/common";

/** `req.user` as set by the JWT strategies (payload `{ sub, email }`) */
type AuthenticatedRequest = {
    readonly user?: { readonly id?: string; readonly sub?: string; };
};

export const UserId = createParamDecorator((data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();

    return (request.user?.sub ?? request.user?.id);
});
