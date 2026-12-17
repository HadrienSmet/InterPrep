import { ForbiddenException, INestApplication } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import * as request from "supertest";

import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE, CsrfGuard, JwtAuthGuard, RefreshTokenGuard } from "src/common";

import { createHttpTestApp, signAccessToken, signRefreshToken } from "../../test-utils/http-app";

import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";

const USER_ID = "user-1";
const SESSION_USER = { cryptoSalt: "salt", email: "a@b.c", id: USER_ID };
const ISSUED = { access_token: "new-access", refresh_token: "new-refresh", user: SESSION_USER };
const refreshCookie = (token: string): string => (`refresh_token=${token}`);
const getSetCookies = (response: request.Response): Array<string> => {
    const header = response.headers["set-cookie"] as unknown as Array<string> | string | undefined;

    return (header === undefined ? [] : [header].flat());
};

describe("AuthController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<AuthService, "signup" | "signin" | "unlock" | "refreshTokens" | "verifyUser" | "logout">>;
    const originalCookieSecure = process.env.COOKIE_SECURE;
    const originalCookieDomain = process.env.COOKIE_DOMAIN;

    beforeEach(async () => {
        delete process.env.COOKIE_SECURE;
        delete process.env.COOKIE_DOMAIN;
        service = {
            signup: jest.fn().mockResolvedValue(ISSUED),
            signin: jest.fn().mockResolvedValue(ISSUED),
            unlock: jest.fn(),
            refreshTokens: jest.fn().mockResolvedValue(ISSUED),
            verifyUser: jest.fn(),
            logout: jest.fn().mockResolvedValue(undefined),
        };
        app = await createHttpTestApp(AuthController, [{ provide: AuthService, useValue: service }]);
    });

    afterEach(async () => {
        await app.close();
        process.env.COOKIE_SECURE = originalCookieSecure;
        process.env.COOKIE_DOMAIN = originalCookieDomain;
        if (originalCookieSecure === undefined) delete process.env.COOKIE_SECURE;
        if (originalCookieDomain === undefined) delete process.env.COOKIE_DOMAIN;
    });

    /** POST with the CSRF header the web client always sends. */
    const post = (route: string) => request(app.getHttpServer()).post(route).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);

    describe("guards", () => {
        it("protects unlock and verify with JwtAuthGuard", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.unklock)).toEqual([JwtAuthGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.verify)).toEqual([JwtAuthGuard]);
        });

        it("protects refresh with the CSRF header check, then RefreshTokenGuard", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.refreshTokens)).toEqual([CsrfGuard, RefreshTokenGuard]);
        });

        it("keeps signup, signin and logout public, behind the CSRF header check only", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController)).toBeUndefined();
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.signup)).toEqual([CsrfGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.signin)).toEqual([CsrfGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.logout)).toEqual([CsrfGuard]);
        });
    });

    describe("POST /auth/unlock", () => {
        it("unlocks the user identified by the access token", async () => {
            service.unlock.mockResolvedValue({ isPasswordValid: true });

            await request(app.getHttpServer())
                .post("/auth/unlock")
                .set("Authorization", `Bearer ${signAccessToken(USER_ID)}`)
                .send({ password: "Str0ng!Pass" })
                .expect(201, { isPasswordValid: true });

            expect(service.unlock).toHaveBeenCalledWith(USER_ID, { password: "Str0ng!Pass" });
        });

        it("rejects requests without a token with 401", async () => {
            await request(app.getHttpServer()).post("/auth/unlock").send({ password: "x" }).expect(401);

            expect(service.unlock).not.toHaveBeenCalled();
        });

        it("rejects a refresh token used as an access token", async () => {
            await request(app.getHttpServer())
                .post("/auth/unlock")
                .set("Authorization", `Bearer ${signRefreshToken(USER_ID)}`)
                .send({ password: "x" })
                .expect(401);

            expect(service.unlock).not.toHaveBeenCalled();
        });
    });

    describe("refresh token cookie", () => {
        it.each([
            ["signin", "/auth/signin", { email: "a@b.c", password: "Str0ng!Pass" }],
            ["signup", "/auth/signup", { email: "a@b.co", password: "Str0ng!Pass" }],
        ])("%s sets the refresh token in an httpOnly cookie and keeps it out of the JSON body", async (_label, route, body) => {
            const response = await post(route).send(body).expect(201);

            expect(response.body).toEqual({ access_token: "new-access", user: SESSION_USER });
            const [cookie] = getSetCookies(response);
            expect(cookie).toMatch(/^refresh_token=new-refresh;/);
            expect(cookie).toContain("Max-Age=604800");
            expect(cookie).toContain("Path=/auth");
            expect(cookie).toContain("HttpOnly");
            expect(cookie).toContain("Secure");
            expect(cookie).toContain("SameSite=Lax");
            expect(cookie).not.toContain("Domain=");
        });

        it("drops Secure when COOKIE_SECURE=false (local http development)", async () => {
            process.env.COOKIE_SECURE = "false";

            const response = await post("/auth/signin").send({ email: "a@b.c", password: "x" }).expect(201);

            expect(getSetCookies(response)[0]).not.toContain("Secure");
        });

        it("adds the Domain attribute when COOKIE_DOMAIN is set", async () => {
            process.env.COOKIE_DOMAIN = "api.example.com";

            const response = await post("/auth/signin").send({ email: "a@b.c", password: "x" }).expect(201);

            expect(getSetCookies(response)[0]).toContain("Domain=api.example.com");
        });

        it("sets no cookie when signin fails", async () => {
            service.signin.mockRejectedValue(new ForbiddenException("wrong_credentials"));

            const response = await post("/auth/signin").send({ email: "a@b.c", password: "x" }).expect(403);

            expect(getSetCookies(response)).toEqual([]);
        });
    });

    describe("POST /auth/refresh", () => {
        it("passes the user id and the raw refresh token from the cookie, and rotates the cookie", async () => {
            const refreshToken = signRefreshToken(USER_ID);

            const response = await post("/auth/refresh").set("Cookie", refreshCookie(refreshToken)).expect(201);

            expect(service.refreshTokens).toHaveBeenCalledWith(USER_ID, refreshToken);
            expect(response.body).toEqual({ access_token: "new-access", user: SESSION_USER });
            expect(getSetCookies(response)[0]).toMatch(/^refresh_token=new-refresh;.*HttpOnly/);
        });

        it("rejects a request without cookie with 401", async () => {
            await post("/auth/refresh").expect(401);

            expect(service.refreshTokens).not.toHaveBeenCalled();
        });

        it("rejects an invalid cookie with 401 and does not clear it", async () => {
            const response = await post("/auth/refresh").set("Cookie", refreshCookie("not-a-jwt")).expect(401);

            expect(service.refreshTokens).not.toHaveBeenCalled();
            expect(getSetCookies(response)).toEqual([]);
        });

        it("ignores a refresh token sent in the Authorization header", async () => {
            await post("/auth/refresh").set("Authorization", `Bearer ${signRefreshToken(USER_ID)}`).expect(401);

            expect(service.refreshTokens).not.toHaveBeenCalled();
        });

        it("rejects an access token used as a refresh token", async () => {
            await post("/auth/refresh").set("Cookie", refreshCookie(signAccessToken(USER_ID))).expect(401);

            expect(service.refreshTokens).not.toHaveBeenCalled();
        });

        it("answers 403 csrf_header_missing without the custom header, before reading the cookie", async () => {
            const response = await request(app.getHttpServer())
                .post("/auth/refresh")
                .set("Cookie", refreshCookie(signRefreshToken(USER_ID)))
                .expect(403);

            expect(response.body.message).toBe("csrf_header_missing");
            expect(service.refreshTokens).not.toHaveBeenCalled();
        });

        it("rejects a wrong CSRF header value", async () => {
            await request(app.getHttpServer())
                .post("/auth/refresh")
                .set(CSRF_HEADER_NAME, "XMLHttpRequest")
                .set("Cookie", refreshCookie(signRefreshToken(USER_ID)))
                .expect(403);
        });
    });

    describe("POST /auth/logout", () => {
        it("revokes the presented refresh token and expires the cookie with the same attributes", async () => {
            const refreshToken = signRefreshToken(USER_ID);

            const response = await post("/auth/logout").set("Cookie", refreshCookie(refreshToken)).expect(204);

            expect(service.logout).toHaveBeenCalledWith(refreshToken);
            const [cookie] = getSetCookies(response);
            expect(cookie).toMatch(/^refresh_token=;/);
            expect(cookie).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
            expect(cookie).toContain("Path=/auth");
            expect(cookie).toContain("HttpOnly");
            expect(cookie).toContain("SameSite=Lax");
        });

        it("is idempotent without cookie: still answers 204 and clears the cookie", async () => {
            const response = await post("/auth/logout").expect(204);

            expect(service.logout).toHaveBeenCalledWith(undefined);
            expect(getSetCookies(response)[0]).toMatch(/^refresh_token=;/);
        });

        it("requires the CSRF header", async () => {
            await request(app.getHttpServer()).post("/auth/logout").expect(403);

            expect(service.logout).not.toHaveBeenCalled();
        });
    });

    describe("GET /auth/verify", () => {
        it("verifies the user identified by the access token", async () => {
            service.verifyUser.mockResolvedValue({ userId: USER_ID, email: "a@b.c" });

            await request(app.getHttpServer()).get("/auth/verify").set("Authorization", `Bearer ${signAccessToken(USER_ID)}`).expect(200);

            expect(service.verifyUser).toHaveBeenCalledWith(USER_ID);
        });
    });

    describe("public routes", () => {
        it.each(["/auth/signin", "/auth/signup"])("rejects %s without the CSRF header with 403", async (route) => {
            await request(app.getHttpServer()).post(route).send({ email: "a@b.co", password: "Str0ng!Pass" }).expect(403);

            expect(service.signin).not.toHaveBeenCalled();
            expect(service.signup).not.toHaveBeenCalled();
        });

        it("forwards the signup body to the service without requiring a token", async () => {
            const body = { email: "a@b.co", password: "Str0ng!Pass" };

            await post("/auth/signup").send(body).expect(201);

            expect(service.signup).toHaveBeenCalledWith(body);
        });

        it("forwards the signin body to the service without requiring a token", async () => {
            const body = { email: "a@b.c", password: "Str0ng!Pass" };

            await post("/auth/signin").send(body).expect(201);

            expect(service.signin).toHaveBeenCalledWith(body);
        });
    });


    describe("validation (global ValidationPipe, S1)", () => {
        it("accepts the web unlock payload, which also sends the (ignored) userId", async () => {
            service.unlock.mockResolvedValue({ isPasswordValid: true });

            await request(app.getHttpServer())
                .post("/auth/unlock")
                .set("Authorization", `Bearer ${signAccessToken(USER_ID)}`)
                .send({ password: "whatever", userId: "someone-else" })
                .expect(201);

            expect(service.unlock).toHaveBeenCalledWith(USER_ID, expect.objectContaining({ password: "whatever" }));
        });

        it("rejects an unlock payload with an unknown field with 400", async () => {
            await request(app.getHttpServer())
                .post("/auth/unlock")
                .set("Authorization", `Bearer ${signAccessToken(USER_ID)}`)
                .send({ password: "whatever", isAdmin: true })
                .expect(400);

            expect(service.unlock).not.toHaveBeenCalled();
        });

        it("lets signin through with a malformed email or weak password so the service answers 'wrong_credentials'", async () => {
            await post("/auth/signin").send({ email: "not-an-email", password: "weak" }).expect(201);

            expect(service.signin).toHaveBeenCalledWith({ email: "not-an-email", password: "weak" });
        });

        it("rejects a signin without password with 400", async () => {
            await post("/auth/signin").send({ email: "a@b.co" }).expect(400);

            expect(service.signin).not.toHaveBeenCalled();
        });

        it.each([
            ["a weak password", { email: "a@b.co", password: "password" }],
            ["an invalid email", { email: "not-an-email", password: "Str0ng!Pass" }],
            ["an unknown field", { email: "a@b.co", password: "Str0ng!Pass", role: "admin" }],
        ])("rejects a signup with %s with 400", async (_, body) => {
            await post("/auth/signup").send(body).expect(400);

            expect(service.signup).not.toHaveBeenCalled();
        });
    });
});
