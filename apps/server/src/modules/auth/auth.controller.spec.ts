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
const AUTH_KEY = Buffer.alloc(32, 1).toString("base64");
const KDF_PARAMS = { algo: "argon2id" as const, memoryKiB: 65536, iterations: 3, parallelism: 1 };
const SIGNUP_BODY = {
    email: "a@b.co",
    authKey: AUTH_KEY,
    kdfSalt: Buffer.alloc(16, 3).toString("base64"),
    kdfParams: KDF_PARAMS,
    wrappedDek: `dek:v1:${"A".repeat(40)}${"_-".repeat(20)}`,
    recoveryAuth: Buffer.alloc(32, 2).toString("base64"),
    wrappedDekRecovery: `dek:v1:${"b".repeat(80)}`,
};
const { email: _email, ...V2_KEYS } = SIGNUP_BODY;
const UPGRADE_BODY = { ...V2_KEYS, password: "legacy-password" };
const refreshCookie = (token: string): string => (`refresh_token=${token}`);
const getSetCookies = (response: request.Response): Array<string> => {
    const header = response.headers["set-cookie"] as unknown as Array<string> | string | undefined;

    return (header === undefined ? [] : [header].flat());
};

describe("AuthController", () => {
    let app: INestApplication;
    let service: jest.Mocked<Pick<AuthService, "prelogin" | "signup" | "signin" | "upgrade" | "unlock" | "refreshTokens" | "verifyUser" | "logout" | "changePassword" | "replaceRecoveryKey" | "startRecovery" | "completeRecovery">>;
    const originalCookieSecure = process.env.COOKIE_SECURE;
    const originalCookieDomain = process.env.COOKIE_DOMAIN;

    beforeEach(async () => {
        delete process.env.COOKIE_SECURE;
        delete process.env.COOKIE_DOMAIN;
        service = {
            prelogin: jest.fn(),
            upgrade: jest.fn(),
            signup: jest.fn().mockResolvedValue(ISSUED),
            signin: jest.fn().mockResolvedValue(ISSUED),
            unlock: jest.fn(),
            refreshTokens: jest.fn().mockResolvedValue(ISSUED),
            verifyUser: jest.fn(),
            logout: jest.fn().mockResolvedValue(undefined),
            changePassword: jest.fn().mockResolvedValue(ISSUED),
            replaceRecoveryKey: jest.fn(),
            startRecovery: jest.fn(),
            completeRecovery: jest.fn().mockResolvedValue(ISSUED),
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
        it("protects unlock, upgrade and verify with JwtAuthGuard", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.unklock)).toEqual([JwtAuthGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.upgrade)).toEqual([JwtAuthGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.verify)).toEqual([JwtAuthGuard]);
        });

        it("protects refresh with the CSRF header check, then RefreshTokenGuard", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.refreshTokens)).toEqual([CsrfGuard, RefreshTokenGuard]);
        });

        it("keeps prelogin, signup, signin and logout public, behind the CSRF header check only", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController)).toBeUndefined();
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.prelogin)).toEqual([CsrfGuard]);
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

    describe("POST /auth/prelogin", () => {
        it("answers the KDF parameters of the email without requiring a token", async () => {
            const answer = { kdfVersion: 2, kdfSalt: SIGNUP_BODY.kdfSalt, kdfParams: KDF_PARAMS };
            service.prelogin.mockResolvedValue(answer);

            const response = await post("/auth/prelogin").send({ email: "a@b.c" }).expect(201, answer);

            expect(service.prelogin).toHaveBeenCalledWith({ email: "a@b.c" });
            expect(getSetCookies(response)).toEqual([]);
        });

        it("requires the CSRF header", async () => {
            await request(app.getHttpServer()).post("/auth/prelogin").send({ email: "a@b.c" }).expect(403);

            expect(service.prelogin).not.toHaveBeenCalled();
        });
    });

    describe("POST /auth/upgrade", () => {
        it("upgrades the user identified by the access token", async () => {
            service.upgrade.mockResolvedValue({ kdfVersion: 2 });

            await request(app.getHttpServer())
                .post("/auth/upgrade")
                .set("Authorization", `Bearer ${signAccessToken(USER_ID)}`)
                .send(UPGRADE_BODY)
                .expect(201, { kdfVersion: 2 });

            expect(service.upgrade).toHaveBeenCalledWith(USER_ID, UPGRADE_BODY);
        });

        it("rejects requests without a token with 401", async () => {
            await request(app.getHttpServer()).post("/auth/upgrade").send(UPGRADE_BODY).expect(401);

            expect(service.upgrade).not.toHaveBeenCalled();
        });
    });

    describe("refresh token cookie", () => {
        it.each([
            ["signin", "/auth/signin", { email: "a@b.c", password: "Str0ng!Pass" }],
            ["signup", "/auth/signup", SIGNUP_BODY],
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

    describe("password change and recovery", () => {
        const RECOVERY_AUTH = SIGNUP_BODY.recoveryAuth;
        const PASSWORD_BODY = {
            currentAuthKey: Buffer.alloc(32, 9).toString("base64"),
            authKey: AUTH_KEY,
            kdfSalt: SIGNUP_BODY.kdfSalt,
            kdfParams: KDF_PARAMS,
            wrappedDek: SIGNUP_BODY.wrappedDek,
        };
        const RECOVERY_KEY_BODY = { authKey: AUTH_KEY, recoveryAuth: RECOVERY_AUTH, wrappedDekRecovery: SIGNUP_BODY.wrappedDekRecovery };
        const RECOVERY_START_BODY = { email: "a@b.c", recoveryAuth: RECOVERY_AUTH };
        const RECOVERY_COMPLETE_BODY = {
            email: "a@b.c",
            recoveryAuth: RECOVERY_AUTH,
            authKey: AUTH_KEY,
            kdfSalt: SIGNUP_BODY.kdfSalt,
            kdfParams: KDF_PARAMS,
            wrappedDek: SIGNUP_BODY.wrappedDek,
            newRecoveryAuth: Buffer.alloc(32, 5).toString("base64"),
            newWrappedDekRecovery: `dek:v1:${"c".repeat(80)}`,
        };
        const withToken = (method: "post" | "put", route: string) => request(app.getHttpServer())[method](route).set("Authorization", `Bearer ${signAccessToken(USER_ID)}`);

        it("protects password and recovery-key with JwtAuthGuard, recovery start / complete with the CSRF header check only", () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.changePassword)).toEqual([JwtAuthGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.replaceRecoveryKey)).toEqual([JwtAuthGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.startRecovery)).toEqual([CsrfGuard]);
            expect(Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.completeRecovery)).toEqual([CsrfGuard]);
        });

        it("POST /auth/password changes the password of the token's user and rotates the refresh cookie", async () => {
            const response = await withToken("post", "/auth/password").send(PASSWORD_BODY).expect(201);

            expect(service.changePassword).toHaveBeenCalledWith(USER_ID, PASSWORD_BODY);
            expect(response.body).toEqual({ access_token: "new-access", user: SESSION_USER });
            expect(getSetCookies(response)[0]).toMatch(/^refresh_token=new-refresh;.*HttpOnly/);
        });

        it("PUT /auth/recovery-key replaces the recovery key of the token's user, without touching the cookie", async () => {
            const createdAt = "2026-12-22T10:00:00.000Z";
            service.replaceRecoveryKey.mockResolvedValue({ recoveryKeyCreatedAt: new Date(createdAt) });

            const response = await withToken("put", "/auth/recovery-key").send(RECOVERY_KEY_BODY).expect(200, { recoveryKeyCreatedAt: createdAt });

            expect(service.replaceRecoveryKey).toHaveBeenCalledWith(USER_ID, RECOVERY_KEY_BODY);
            expect(getSetCookies(response)).toEqual([]);
        });

        it.each([
            ["post", "/auth/password", PASSWORD_BODY],
            ["put", "/auth/recovery-key", RECOVERY_KEY_BODY],
        ] as const)("%s %s rejects requests without a token with 401", async (method, route, body) => {
            await request(app.getHttpServer())[method](route).send(body).expect(401);

            expect(service.changePassword).not.toHaveBeenCalled();
            expect(service.replaceRecoveryKey).not.toHaveBeenCalled();
        });

        it("POST /auth/recovery/start returns the recovery-wrapped key without a token nor a cookie", async () => {
            service.startRecovery.mockResolvedValue({ wrappedDekRecovery: SIGNUP_BODY.wrappedDekRecovery });

            const response = await post("/auth/recovery/start").send(RECOVERY_START_BODY).expect(201, { wrappedDekRecovery: SIGNUP_BODY.wrappedDekRecovery });

            expect(service.startRecovery).toHaveBeenCalledWith(RECOVERY_START_BODY);
            expect(getSetCookies(response)).toEqual([]);
        });

        it("POST /auth/recovery/complete signs the user in and sets the refresh cookie", async () => {
            const response = await post("/auth/recovery/complete").send(RECOVERY_COMPLETE_BODY).expect(201);

            expect(service.completeRecovery).toHaveBeenCalledWith(RECOVERY_COMPLETE_BODY);
            expect(response.body).toEqual({ access_token: "new-access", user: SESSION_USER });
            expect(getSetCookies(response)[0]).toMatch(/^refresh_token=new-refresh;.*HttpOnly/);
        });

        it("sets no cookie when recovery/complete fails", async () => {
            service.completeRecovery.mockRejectedValue(new ForbiddenException("recovery_failed"));

            const response = await post("/auth/recovery/complete").send(RECOVERY_COMPLETE_BODY).expect(403);

            expect(response.body.message).toBe("recovery_failed");
            expect(getSetCookies(response)).toEqual([]);
        });

        it.each([
            ["/auth/recovery/start", RECOVERY_START_BODY],
            ["/auth/recovery/complete", RECOVERY_COMPLETE_BODY],
        ])("rejects %s without the CSRF header with 403", async (route, body) => {
            await request(app.getHttpServer()).post(route).send(body).expect(403);

            expect(service.startRecovery).not.toHaveBeenCalled();
            expect(service.completeRecovery).not.toHaveBeenCalled();
        });

        it("lets a malformed email through recovery/start so the service answers 'recovery_failed'", async () => {
            await post("/auth/recovery/start").send({ ...RECOVERY_START_BODY, email: "not-an-email" }).expect(201);

            expect(service.startRecovery).toHaveBeenCalledWith({ ...RECOVERY_START_BODY, email: "not-an-email" });
        });

        it.each([
            ["a missing currentAuthKey", { ...PASSWORD_BODY, currentAuthKey: undefined }],
            ["a malformed currentAuthKey", { ...PASSWORD_BODY, currentAuthKey: "short" }],
            ["a malformed authKey", { ...PASSWORD_BODY, authKey: `${"_".repeat(43)}=` }],
            ["a bad kdfSalt", { ...PASSWORD_BODY, kdfSalt: AUTH_KEY }],
            ["kdfParams out of bounds", { ...PASSWORD_BODY, kdfParams: { ...KDF_PARAMS, iterations: 1 } }],
            ["a bad wrappedDek", { ...PASSWORD_BODY, wrappedDek: "dek:v1:short" }],
            ["recovery material", { ...PASSWORD_BODY, wrappedDekRecovery: SIGNUP_BODY.wrappedDekRecovery }],
            ["a legacy password", { ...PASSWORD_BODY, password: "x" }],
        ])("rejects a password change with %s with 400", async (_, body) => {
            await withToken("post", "/auth/password").send(body).expect(400);

            expect(service.changePassword).not.toHaveBeenCalled();
        });

        it.each([
            ["a missing authKey", { ...RECOVERY_KEY_BODY, authKey: undefined }],
            ["a malformed recoveryAuth", { ...RECOVERY_KEY_BODY, recoveryAuth: "not-base64" }],
            ["a bad wrappedDekRecovery", { ...RECOVERY_KEY_BODY, wrappedDekRecovery: `dek:v2:${"A".repeat(80)}` }],
            ["an unknown field", { ...RECOVERY_KEY_BODY, recoveryKeyCreatedAt: "2000-01-01" }],
        ])("rejects a recovery key replacement with %s with 400", async (_, body) => {
            await withToken("put", "/auth/recovery-key").send(body).expect(400);

            expect(service.replaceRecoveryKey).not.toHaveBeenCalled();
        });

        it.each([
            ["no email", { recoveryAuth: RECOVERY_AUTH }],
            ["an empty email", { ...RECOVERY_START_BODY, email: "" }],
            ["no recoveryAuth", { email: "a@b.c" }],
            ["a malformed recoveryAuth", { ...RECOVERY_START_BODY, recoveryAuth: Buffer.alloc(16, 1).toString("base64") }],
            ["an unknown field", { ...RECOVERY_START_BODY, authKey: AUTH_KEY }],
        ])("rejects a recovery start with %s with 400", async (_, body) => {
            await post("/auth/recovery/start").send(body).expect(400);

            expect(service.startRecovery).not.toHaveBeenCalled();
        });

        it.each([
            ["no email", { ...RECOVERY_COMPLETE_BODY, email: undefined }],
            ["a missing recoveryAuth", { ...RECOVERY_COMPLETE_BODY, recoveryAuth: undefined }],
            ["a malformed authKey", { ...RECOVERY_COMPLETE_BODY, authKey: "short" }],
            ["a bad kdfSalt", { ...RECOVERY_COMPLETE_BODY, kdfSalt: "" }],
            ["missing kdfParams", { ...RECOVERY_COMPLETE_BODY, kdfParams: undefined }],
            ["kdfParams out of bounds", { ...RECOVERY_COMPLETE_BODY, kdfParams: { ...KDF_PARAMS, memoryKiB: 1024 } }],
            ["a bad wrappedDek", { ...RECOVERY_COMPLETE_BODY, wrappedDek: "A".repeat(80) }],
            ["a missing newRecoveryAuth", { ...RECOVERY_COMPLETE_BODY, newRecoveryAuth: undefined }],
            ["a bad newWrappedDekRecovery", { ...RECOVERY_COMPLETE_BODY, newWrappedDekRecovery: `dek:v1:${"+".repeat(80)}` }],
            ["an unknown field", { ...RECOVERY_COMPLETE_BODY, wrappedDekRecovery: SIGNUP_BODY.wrappedDekRecovery }],
        ])("rejects a recovery completion with %s with 400", async (_, body) => {
            await post("/auth/recovery/complete").send(body).expect(400);

            expect(service.completeRecovery).not.toHaveBeenCalled();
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
        it.each([
            ["/auth/signin", { email: "a@b.co", password: "Str0ng!Pass" }],
            ["/auth/signup", SIGNUP_BODY],
        ])("rejects %s without the CSRF header with 403", async (route, body) => {
            await request(app.getHttpServer()).post(route).send(body).expect(403);

            expect(service.signin).not.toHaveBeenCalled();
            expect(service.signup).not.toHaveBeenCalled();
        });

        it("forwards the signup body to the service without requiring a token", async () => {
            await post("/auth/signup").send(SIGNUP_BODY).expect(201);

            expect(service.signup).toHaveBeenCalledWith(SIGNUP_BODY);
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

        it("rejects a signin with neither password nor authKey with 400", async () => {
            await post("/auth/signin").send({ email: "a@b.co" }).expect(400);

            expect(service.signin).not.toHaveBeenCalled();
        });

        it("accepts a v2 signin with an authKey and no password", async () => {
            await post("/auth/signin").send({ email: "a@b.c", authKey: AUTH_KEY }).expect(201);

            expect(service.signin).toHaveBeenCalledWith({ email: "a@b.c", authKey: AUTH_KEY });
        });

        it.each([
            ["a 31-byte authKey", { authKey: Buffer.alloc(31, 1).toString("base64") }],
            ["a 33-byte authKey", { authKey: Buffer.alloc(33, 1).toString("base64") }],
            ["a base64url authKey", { authKey: `${"_".repeat(43)}=` }],
        ])("rejects a signin with %s with 400", async (_label, fields) => {
            await post("/auth/signin").send({ email: "a@b.c", ...fields }).expect(400);

            expect(service.signin).not.toHaveBeenCalled();
        });

        it("accepts a valid v2 signup body", async () => {
            await post("/auth/signup").send(SIGNUP_BODY).expect(201);

            expect(service.signup).toHaveBeenCalledWith(SIGNUP_BODY);
        });

        it.each([
            ["a password instead of the keys", { email: "a@b.co", password: "Str0ng!Pass" }],
            ["a password next to the keys", { ...SIGNUP_BODY, password: "Str0ng!Pass" }],
            ["an invalid email", { ...SIGNUP_BODY, email: "not-an-email" }],
            ["an unknown field", { ...SIGNUP_BODY, role: "admin" }],
            ["a missing authKey", { ...SIGNUP_BODY, authKey: undefined }],
            ["a 16-byte authKey", { ...SIGNUP_BODY, authKey: Buffer.alloc(16, 1).toString("base64") }],
            ["a 32-byte recoveryAuth without padding", { ...SIGNUP_BODY, recoveryAuth: AUTH_KEY.slice(0, 43) }],
            ["a 32-byte kdfSalt", { ...SIGNUP_BODY, kdfSalt: AUTH_KEY }],
            ["a 15-byte kdfSalt", { ...SIGNUP_BODY, kdfSalt: Buffer.alloc(15, 3).toString("base64") }],
            ["a wrappedDek without the dek:v1: prefix", { ...SIGNUP_BODY, wrappedDek: "A".repeat(80) }],
            ["a dek:v2: envelope", { ...SIGNUP_BODY, wrappedDek: `dek:v2:${"A".repeat(80)}` }],
            ["a wrappedDek one character short", { ...SIGNUP_BODY, wrappedDek: `dek:v1:${"A".repeat(79)}` }],
            ["a wrappedDekRecovery with standard base64 characters", { ...SIGNUP_BODY, wrappedDekRecovery: `dek:v1:${"+".repeat(80)}` }],
            ["missing kdfParams", { ...SIGNUP_BODY, kdfParams: undefined }],
            ["a pbkdf2 algo", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, algo: "pbkdf2-sha256" } }],
            ["memoryKiB below 19456", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, memoryKiB: 19455 } }],
            ["memoryKiB above 1048576", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, memoryKiB: 1048577 } }],
            ["1 iteration", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, iterations: 1 } }],
            ["11 iterations", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, iterations: 11 } }],
            ["a fractional iteration count", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, iterations: 2.5 } }],
            ["parallelism 0", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, parallelism: 0 } }],
            ["parallelism 5", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, parallelism: 5 } }],
            ["a numeric string for memoryKiB", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, memoryKiB: "65536" } }],
            ["an unknown kdfParams field", { ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, hashLength: 64 } }],
        ])("rejects a signup with %s with 400", async (_, body) => {
            await post("/auth/signup").send(body).expect(400);

            expect(service.signup).not.toHaveBeenCalled();
        });

        it.each([
            ["the lower bounds", { algo: "argon2id", memoryKiB: 19456, iterations: 2, parallelism: 1 }],
            ["the upper bounds", { algo: "argon2id", memoryKiB: 1048576, iterations: 10, parallelism: 4 }],
        ])("accepts kdfParams at %s", async (_, kdfParams) => {
            await post("/auth/signup").send({ ...SIGNUP_BODY, kdfParams }).expect(201);
        });

        it.each([
            ["no legacy password", { ...UPGRADE_BODY, password: undefined }],
            ["an email", { ...UPGRADE_BODY, email: "a@b.c" }],
            ["a bad wrappedDek", { ...UPGRADE_BODY, wrappedDek: "dek:v1:short" }],
            ["a bad recoveryAuth", { ...UPGRADE_BODY, recoveryAuth: "not-base64" }],
            ["a bad kdfSalt", { ...UPGRADE_BODY, kdfSalt: "" }],
            ["kdfParams out of bounds", { ...UPGRADE_BODY, kdfParams: { ...KDF_PARAMS, memoryKiB: 1024 } }],
        ])("rejects an upgrade with %s with 400", async (_, body) => {
            await request(app.getHttpServer())
                .post("/auth/upgrade")
                .set("Authorization", `Bearer ${signAccessToken(USER_ID)}`)
                .send(body)
                .expect(400);

            expect(service.upgrade).not.toHaveBeenCalled();
        });

        it("accepts a v2 unlock with an authKey and rejects a malformed one", async () => {
            service.unlock.mockResolvedValue({ wrappedDek: SIGNUP_BODY.wrappedDek });
            const unlock = (body: object) => request(app.getHttpServer())
                .post("/auth/unlock")
                .set("Authorization", `Bearer ${signAccessToken(USER_ID)}`)
                .send(body);

            await unlock({ authKey: AUTH_KEY }).expect(201, { wrappedDek: SIGNUP_BODY.wrappedDek });
            expect(service.unlock).toHaveBeenCalledWith(USER_ID, { authKey: AUTH_KEY });

            await unlock({ authKey: "short" }).expect(400);
            await unlock({}).expect(400);
            expect(service.unlock).toHaveBeenCalledTimes(1);
        });

        it.each([
            ["no email", {}],
            ["an empty email", { email: "" }],
            ["an unknown field", { email: "a@b.c", kdfVersion: 2 }],
        ])("rejects a prelogin with %s with 400", async (_, body) => {
            await post("/auth/prelogin").send(body).expect(400);

            expect(service.prelogin).not.toHaveBeenCalled();
        });
    });
});
