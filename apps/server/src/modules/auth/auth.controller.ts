import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from "@nestjs/common";
import { Request, Response } from "express";

import { CsrfGuard, JwtAuthGuard, readCookie, RefreshTokenGuard, UserId } from "src/common";

import { AuthService } from "./auth.service";
import { CheckDto, SigninDto, SignupDto, UnlockDto } from "./dto";
import { clearRefreshTokenCookie, REFRESH_TOKEN_COOKIE_NAME, setRefreshTokenCookie } from "./refresh-token.cookie";

type IssuedSession = Awaited<ReturnType<AuthService["signin"]>>;

/** Moves the refresh token from the service result into the httpOnly cookie: the JSON body never contains it. */
const sendSession = (response: Response, { refresh_token, ...session }: IssuedSession) => {
	setRefreshTokenCookie(response, refresh_token);

	return (session);
};

@Controller("auth")
export class AuthController {
    constructor(private authService: AuthService) { }

    @Post("refresh")
        @UseGuards(CsrfGuard, RefreshTokenGuard)
        async refreshTokens(@Req() req: CheckDto, @Res({ passthrough: true }) response: Response) {
        const userId = req.user.sub;
        const refreshToken = req.user.refreshToken;

        return sendSession(response, await this.authService.refreshTokens(userId, refreshToken));
    }

    @Post("signup")
    @UseGuards(CsrfGuard)
    async signup(@Body() dto: SignupDto, @Res({ passthrough: true }) response: Response) {
        return sendSession(response, await this.authService.signup(dto));
    }

    @Post("signin")
    @UseGuards(CsrfGuard)
    async signin(@Body() dto: SigninDto, @Res({ passthrough: true }) response: Response) {
        return sendSession(response, await this.authService.signin(dto));
    }

    @Post("logout")
    @UseGuards(CsrfGuard)
    @HttpCode(HttpStatus.NO_CONTENT)
    async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
        await this.authService.logout(readCookie(request.headers.cookie, REFRESH_TOKEN_COOKIE_NAME));
        clearRefreshTokenCookie(response);
    }

    @Post("unlock")
    @UseGuards(JwtAuthGuard)
    unklock(@Body() dto: UnlockDto, @UserId() userId: string) {
        return this.authService.unlock(userId, dto);
    }
    @Get("verify")
    @UseGuards(JwtAuthGuard)
    verify(@Req() req: CheckDto) {
		return this.authService.verifyUser(req.user.sub);
    }
}
