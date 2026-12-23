import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import * as request from "supertest";
import { App } from "supertest/types";

import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE, createCorsOptions, createValidationPipe } from "../src/common";
import { AuthModule } from "../src/modules/auth";
import { PrismaService } from "../src/modules/prisma";
import { WorkspaceModule } from "../src/modules/workspace";
import { createPrismaMock, PrismaMock } from "../src/test-utils/prisma.mock";

// v2 account: the browser derives the authKey from the password, the server only stores argon2(authKey)
const AUTH_KEY = Buffer.alloc(32, 1).toString("base64");
const WRONG_AUTH_KEY = Buffer.alloc(32, 2).toString("base64");
const CLIENT_URL = "http://localhost:5173";
const KDF_PARAMS = { algo: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 };
const WORKSPACE_ID = "6f1c1f3e-6a7b-4c84-9d6a-1c1b5b0f2a11";
const WORKSPACE_NAME = `enc:v2:${"A".repeat(40)}`;
const RENAMED_WORKSPACE_NAME = `enc:v2:${"B".repeat(40)}`;
const USER = {
    id: "3f0b8c1e-2d4a-4b6f-9e1a-7c5d2b8a0f11",
    email: "interpreter@test.dev",
    cryptoSalt: "c2FsdA==",
    kdfParams: KDF_PARAMS,
    kdfSalt: Buffer.alloc(16, 3).toString("base64"),
    kdfVersion: 2,
    recoveryKeyCreatedAt: new Date("2026-12-01T10:00:00.000Z"),
    role: "user",
    wrappedDek: `dek:v1:${"A".repeat(80)}`,
};

/**
 * Boots the real AuthModule + WorkspaceModule (controllers, services, passport strategies, JwtModule) with the
 * global ValidationPipe from main.ts. Only PrismaService is replaced by an in-memory mock: no DB, Redis or network.
 * The .env file is not loaded (AppModule's ConfigModule.forRoot() is not imported).
 */
describe("Auth + workspaces (e2e)", () => {
    let app: INestApplication<App>;
    let prisma: PrismaMock;
    // Stored User.hashedRefreshToken, so that rotation and logout are exercised for real (argon2 included)
    let hashedRefreshToken: string | null;

    beforeAll(() => {
        process.env.JWT_SECRET = "e2e-access-secret";
        process.env.JWT_REFRESH_SECRET = "e2e-refresh-secret";
        process.env.CLIENT_URL = CLIENT_URL;
        process.env.COOKIE_SECURE = "false";
    });

    beforeEach(async () => {
        prisma = createPrismaMock();
        hashedRefreshToken = null;
        const authKeyHash = await argon2.hash(AUTH_KEY, { type: argon2.argon2id });
        prisma.user.findUnique.mockImplementation(async ({ where }: { where: { email?: string; id?: string } }) => (
            where.email === USER.email || where.id === USER.id ? { ...USER, authKeyHash, hashedRefreshToken } : null
        ));
        prisma.user.update.mockImplementation(async ({ data }: { data: { hashedRefreshToken?: string | null } }) => {
            if (data.hashedRefreshToken !== undefined) {
                hashedRefreshToken = data.hashedRefreshToken;
            }

            return (USER);
        });

        const moduleRef = await Test.createTestingModule({
            imports: [AuthModule, WorkspaceModule],
        })
            .overrideProvider(PrismaService)
            .useValue(prisma)
            .compile();

        app = moduleRef.createNestApplication({ logger: false });
        app.enableCors(createCorsOptions());
        app.useGlobalPipes(createValidationPipe());
        await app.init();
    });

    afterEach(async () => {
        await app.close();
    });

    /** Requests as the web app sends them: from CLIENT_URL, with the CSRF header. */
    const post = (route: string) => request(app.getHttpServer()).post(route).set("Origin", CLIENT_URL).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    /** `name=value` part of the refresh token Set-Cookie header, as the browser would send it back. */
    const getRefreshCookie = (response: request.Response): string => {
        const setCookies = [response.headers["set-cookie"] as unknown as Array<string> | string].flat();
        const refreshSetCookie = setCookies.find((cookie) => cookie?.startsWith("refresh_token="));
        if (!refreshSetCookie) {
            throw new Error("No refresh_token cookie set");
        }

        return (refreshSetCookie.split(";")[0]);
    };

    const signin = async (): Promise<string> => {
        const response = await post("/auth/signin")
            .send({ email: USER.email, authKey: AUTH_KEY })
            .expect(201);

        return (response.body.access_token as string);
    };

    it("signs in with the authKey: access token + KDF material + wrapped key in the body, refresh token in an httpOnly cookie", async () => {
        const response = await post("/auth/signin")
            .send({ email: USER.email, authKey: AUTH_KEY })
            .expect(201);

        expect(response.body).toEqual({
            access_token: expect.any(String),
            user: {
                cryptoSalt: USER.cryptoSalt,
                email: USER.email,
                id: USER.id,
                kdfParams: KDF_PARAMS,
                kdfSalt: USER.kdfSalt,
                kdfVersion: 2,
                recoveryKeyCreatedAt: USER.recoveryKeyCreatedAt.toISOString(),
                wrappedDek: USER.wrappedDek,
            },
        });
        expect(response.headers["access-control-allow-origin"]).toBe(CLIENT_URL);
        expect(response.headers["access-control-allow-credentials"]).toBe("true");
        const refreshCookie = getRefreshCookie(response);
        expect([response.headers["set-cookie"]].flat()[0]).toMatch(/HttpOnly; SameSite=Lax$/);
        // The refresh token is stored hashed, never in clear
        expect(hashedRefreshToken).toEqual(expect.any(String));
        expect(hashedRefreshToken).not.toBe(refreshCookie.split("=")[1]);
    });

    it("refreshes from the cookie, rotates it, rejects the previous one, and logout revokes the session", async () => {
        const signinResponse = await post("/auth/signin").send({ email: USER.email, authKey: AUTH_KEY }).expect(201);
        const firstCookie = getRefreshCookie(signinResponse);
        // JWTs issued within the same second are identical: wait so the rotated token differs
        await new Promise((resolve) => setTimeout(resolve, 1100));

        const refreshResponse = await post("/auth/refresh").set("Cookie", firstCookie).expect(201);
        const rotatedCookie = getRefreshCookie(refreshResponse);
        expect(refreshResponse.body).toEqual({ access_token: expect.any(String), user: expect.objectContaining({ id: USER.id }) });
        expect(rotatedCookie).not.toBe(firstCookie);

        // The rotated-out token no longer matches the stored hash
        const replayResponse = await post("/auth/refresh").set("Cookie", firstCookie).expect(403);
        expect(replayResponse.body.message).toBe("invalid_token");

        await post("/auth/logout").set("Cookie", rotatedCookie).expect(204);
        expect(hashedRefreshToken).toBeNull();

        const afterLogoutResponse = await post("/auth/refresh").set("Cookie", rotatedCookie).expect(403);
        expect(afterLogoutResponse.body.message).toBe("access_denied");
    }, 20_000);

    it("answers 401 to a refresh without cookie and 403 to one without the CSRF header", async () => {
        await post("/auth/refresh").expect(401);
        await request(app.getHttpServer()).post("/auth/refresh").set("Origin", CLIENT_URL).expect(403);
    });

    it("answers 403 wrong_credentials to an unknown email", async () => {
        const response = await post("/auth/signin")
            .send({ email: "nobody@test.dev", authKey: AUTH_KEY })
            .expect(403);

        expect(response.body.message).toBe("wrong_credentials");
    }, 15_000);

    it("rejects unknown body fields with 400 (global ValidationPipe)", async () => {
        await post("/auth/signin")
            .send({ email: USER.email, authKey: AUTH_KEY, role: "admin" })
            .expect(400);

        expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it("verifies the access token obtained at signin", async () => {
        const accessToken = await signin();

        await request(app.getHttpServer())
            .get("/auth/verify")
            .set("Authorization", `Bearer ${accessToken}`)
            .expect(200, { userId: USER.id, email: USER.email });
    });

    it("answers 401 to a protected route without token", async () => {
        await request(app.getHttpServer()).get("/workspaces").expect(401);
    });

    it("answers 400 wrong_credentials to an unlock with a wrong authKey (no 401/403, so the client doesn't refresh)", async () => {
        const accessToken = await signin();

        const response = await request(app.getHttpServer())
            .post("/auth/unlock")
            .set("Authorization", `Bearer ${accessToken}`)
            .send({ authKey: WRONG_AUTH_KEY, userId: USER.id });

        expect(response.status).toBe(400);
        expect(response.body.message).toBe("wrong_credentials");
    }, 15_000);

    it("answers 404 to POST /auth/upgrade (legacy accounts removed)", async () => {
        const accessToken = await signin();

        await post("/auth/upgrade")
            .set("Authorization", `Bearer ${accessToken}`)
            .send({ password: "Str0ng!Pass" })
            .expect(404);
    });

    it("creates a workspace with its client id for the signed-in user and refuses to let a PATCH change its owner", async () => {
        const accessToken = await signin();
        const workspace = { colorPanelId: null, id: WORKSPACE_ID, languages: ["en", "fr"], name: WORKSPACE_NAME, nativeLanguage: "fr", userId: USER.id };
        prisma.workspace.create.mockResolvedValue(workspace);
        prisma.workspace.findUnique.mockResolvedValue(workspace);
        prisma.workspace.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...workspace, ...data }));

        await request(app.getHttpServer())
            .post("/workspaces")
            .set("Authorization", `Bearer ${accessToken}`)
            .send({ id: WORKSPACE_ID, languages: ["en", "fr"], name: WORKSPACE_NAME, nativeLanguage: "fr" })
            .expect(201, workspace);
        expect(prisma.workspace.create).toHaveBeenCalledWith({
            data: { id: WORKSPACE_ID, languages: ["en", "fr"], name: WORKSPACE_NAME, nativeLanguage: "fr", userId: USER.id },
        });

        // The web client PATCHes the whole workspace object back
        const response = await request(app.getHttpServer())
            .patch(`/workspaces/${WORKSPACE_ID}`)
            .set("Authorization", `Bearer ${accessToken}`)
            .send({ ...workspace, name: RENAMED_WORKSPACE_NAME, userId: "another-user" })
            .expect(200);

        expect(response.body.userId).toBe(USER.id);
        const [{ data }] = prisma.workspace.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }];
        expect(data).not.toHaveProperty("userId");
        expect(data.name).toBe(RENAMED_WORKSPACE_NAME);
    });

    it("answers 400 to a workspace create without client id or with a plaintext name, and writes nothing", async () => {
        const accessToken = await signin();

        await request(app.getHttpServer())
            .post("/workspaces")
            .set("Authorization", `Bearer ${accessToken}`)
            .send({ languages: ["en", "fr"], name: WORKSPACE_NAME, nativeLanguage: "fr" })
            .expect(400);
        await request(app.getHttpServer())
            .post("/workspaces")
            .set("Authorization", `Bearer ${accessToken}`)
            .send({ id: WORKSPACE_ID, languages: ["en", "fr"], name: "UN", nativeLanguage: "fr" })
            .expect(400);

        expect(prisma.workspace.create).not.toHaveBeenCalled();
    });
});
