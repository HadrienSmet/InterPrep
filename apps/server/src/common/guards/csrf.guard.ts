import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Request } from "express";

export const CSRF_HEADER_NAME = "X-Requested-With";
export const CSRF_HEADER_VALUE = "leonor";

/**
 * CSRF protection for the routes that set or read the refresh token cookie (signup, signin, refresh, logout).
 * A custom header cannot be added by an HTML form, and a cross-origin `fetch` adding it triggers a CORS preflight
 * that only `CLIENT_URL` passes. Together with `SameSite=Lax` this blocks cross-site and same-site-but-cross-origin
 * (sibling subdomain) forgeries. Answers 403 `csrf_header_missing`.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
	canActivate(context: ExecutionContext): boolean {
		const request = context.switchToHttp().getRequest<Request>();

		if (request.headers[CSRF_HEADER_NAME.toLowerCase()] !== CSRF_HEADER_VALUE) {
			throw new ForbiddenException("csrf_header_missing");
		}

		return (true);
	}
}
