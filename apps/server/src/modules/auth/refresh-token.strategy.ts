import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";

import { Request } from "express";
import { Strategy, StrategyOptionsWithRequest } from "passport-jwt";

import { readCookie } from "src/common";

import { REFRESH_TOKEN_COOKIE_NAME } from "./refresh-token.cookie";

const extractRefreshTokenFromCookie = (request: Request): string | null => (
	readCookie(request.headers.cookie, REFRESH_TOKEN_COOKIE_NAME) ?? null
);

/**
 * "jwt-refresh": the refresh token is read from the httpOnly cookie only (never from the Authorization header).
 * Missing, expired or badly signed token → 401. The stored-hash check and rotation happen in AuthService.refreshTokens.
 */
@Injectable()
export class RefreshTokenStrategy extends PassportStrategy(Strategy, "jwt-refresh") {
    constructor() {
        const options: StrategyOptionsWithRequest = {
            jwtFromRequest: extractRefreshTokenFromCookie,
            secretOrKey: process.env.JWT_REFRESH_SECRET ?? "",
            passReqToCallback: true,
        };

        super(options);
    }

    validate(req: Request, payload: { readonly email?: string; readonly sub: string; }) {
        return {
            ...payload,
            refreshToken: extractRefreshTokenFromCookie(req),
        };
    }
}
