// Jest has no mapper for the tsconfig "src/*" alias used by production code: point it to the real module,
// with `sleep` stubbed so the anti brute-force delay doesn't slow the suite down
jest.mock("src/common", () => ({ ...jest.requireActual("src/common"), sleep: jest.fn().mockResolvedValue(undefined) }));
// argon2 is a native, deliberately slow hash: stub it and assert how it is used instead
jest.mock("argon2", () => ({ argon2id: 2, hash: jest.fn(), verify: jest.fn() }));

import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";

import { sleep } from "src/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { AuthService } from "./auth.service";

const ACCESS_SECRET = "access-secret";
const REFRESH_SECRET = "refresh-secret";
const USER = {
    id: "user-1",
    email: "interpreter@test.dev",
    passwordHash: "hashed-password",
    hashedRefreshToken: "hashed-refresh-token",
    cryptoSalt: "salt-b64",
    role: "user",
};
const CREDENTIALS = { email: USER.email, password: "Str0ng!Pass" };

describe("AuthService", () => {
    const argon2Mock = jest.mocked(argon2);
    const sleepMock = jest.mocked(sleep);
    const originalEnv = process.env;
    const jwt = new JwtService();
    let prisma: PrismaMock;
    let service: AuthService;

    beforeEach(() => {
        process.env = { ...originalEnv, JWT_SECRET: ACCESS_SECRET, JWT_REFRESH_SECRET: REFRESH_SECRET };
        jest.clearAllMocks();
        argon2Mock.hash.mockImplementation(async (plain: string | Buffer) => `argon2(${plain.toString()})`);
        prisma = createPrismaMock();
        service = new AuthService(asPrismaService(prisma), jwt);
    });

    afterEach(() => {
        process.env = originalEnv;
    });

    describe("generateTokens", () => {
        it("issues a 15-minute access token and a 7-day refresh token signed with distinct secrets", async () => {
            const { access_token, refresh_token } = await service.generateTokens(USER.id, USER.email);

            const access = jwt.verify<{ sub: string; email: string; iat: number; exp: number; }>(access_token, { secret: ACCESS_SECRET });
            const refresh = jwt.verify<{ sub: string; iat: number; exp: number; }>(refresh_token, { secret: REFRESH_SECRET });
            expect(access).toEqual(expect.objectContaining({ sub: USER.id, email: USER.email }));
            expect(access.exp - access.iat).toBe(15 * 60);
            expect(refresh.sub).toBe(USER.id);
            expect(refresh.exp - refresh.iat).toBe(7 * 24 * 60 * 60);
            expect(() => jwt.verify(refresh_token, { secret: ACCESS_SECRET })).toThrow();
        });
    });

    describe("signup", () => {
        it("creates the user with an argon2id password hash and a random crypto salt", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockImplementation(async ({ data }: { data: Record<string, string> }) => ({ ...data, id: USER.id }));

            const result = await service.signup(CREDENTIALS);

            expect(argon2Mock.hash).toHaveBeenCalledWith(CREDENTIALS.password, { type: argon2.argon2id });
            const { data } = prisma.user.create.mock.calls[0][0] as { data: Record<string, string> };
            expect(data).toEqual(expect.objectContaining({ email: USER.email, passwordHash: `argon2(${CREDENTIALS.password})`, role: "user" }));
            expect(Buffer.from(data.cryptoSalt, "base64")).toHaveLength(16);
            expect(result.user).toEqual({ id: USER.id, email: USER.email, cryptoSalt: data.cryptoSalt });
        });

        it("returns tokens and stores only a hash of the refresh token", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(USER);

            const result = await service.signup(CREDENTIALS);

            expect(result.access_token).toEqual(expect.any(String));
            expect(prisma.user.update).toHaveBeenCalledWith({
                where: { id: USER.id },
                data: { hashedRefreshToken: `argon2(${result.refresh_token})` },
            });
        });

        it("never returns the password hash", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(USER);

            const result = await service.signup(CREDENTIALS);

            expect(JSON.stringify(result)).not.toContain(USER.passwordHash);
        });

        it("throws ForbiddenException 'already_exists' and creates nothing when the email is taken", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);

            await expect(service.signup(CREDENTIALS)).rejects.toThrow(new ForbiddenException("already_exists"));
            expect(prisma.user.create).not.toHaveBeenCalled();
        });
    });

    describe("signin", () => {
        it("returns tokens and the public user when the password matches", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.signin(CREDENTIALS);

            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.passwordHash, CREDENTIALS.password);
            expect(result.user).toEqual({ id: USER.id, email: USER.email, cryptoSalt: USER.cryptoSalt });
            expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { hashedRefreshToken: `argon2(${result.refresh_token})` } }));
        });

        it("throws ForbiddenException 'wrong_credentials' when the email is unknown", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.signin(CREDENTIALS)).rejects.toThrow(new ForbiddenException("wrong_credentials"));
        });

        it("throws ForbiddenException 'wrong_credentials' after a delay when the password is wrong", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            await expect(service.signin(CREDENTIALS)).rejects.toThrow(new ForbiddenException("wrong_credentials"));
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });
    });

    describe("unlock", () => {
        it("looks the user up by the id from the JWT, not by a client-supplied email", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.unlock(USER.id, { password: CREDENTIALS.password })).resolves.toEqual({ isPasswordValid: true });
            expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: USER.id } });
            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.passwordHash, CREDENTIALS.password);
        });

        it("ignores an email smuggled into the body", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            await service.unlock(USER.id, { password: CREDENTIALS.password, email: "victim@test.dev" } as never);

            expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: USER.id } });
        });

        it("throws ForbiddenException 'user_not_found' when the user no longer exists", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.unlock(USER.id, { password: "x" })).rejects.toThrow(new ForbiddenException("user_not_found"));
        });

        it("rejects with 'wrong_credentials' after a delay when the password is wrong", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            await expect(service.unlock(USER.id, { password: "wrong" })).rejects.toThrow("wrong_credentials");
            expect(sleepMock).toHaveBeenCalledWith(2000);
        });

        // 400, not 401/403: the web client's call() refreshes the token and retries on 401/403 (S4)
        it("rejects a wrong password with 400 BadRequestException 'wrong_credentials' (S4)", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            const unlocking = service.unlock(USER.id, { password: "wrong" });

            await expect(unlocking).rejects.toBeInstanceOf(BadRequestException);
            await expect(unlocking).rejects.toThrow("wrong_credentials");
        });
    });

    describe("refreshTokens", () => {
        it("rotates tokens when the refresh token matches the stored hash", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.refreshTokens(USER.id, "raw-refresh-token");

            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.hashedRefreshToken, "raw-refresh-token");
            expect(prisma.user.update).toHaveBeenCalledWith({
                where: { id: USER.id },
                data: { hashedRefreshToken: `argon2(${result.refresh_token})` },
            });
        });

        it("throws ForbiddenException 'access_denied' when the user has no stored refresh token", async () => {
            prisma.user.findUnique.mockResolvedValue({ ...USER, hashedRefreshToken: null });

            await expect(service.refreshTokens(USER.id, "raw")).rejects.toThrow(new ForbiddenException("access_denied"));
            expect(argon2Mock.verify).not.toHaveBeenCalled();
        });

        it("throws ForbiddenException 'access_denied' when the user does not exist", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.refreshTokens(USER.id, "raw")).rejects.toThrow(new ForbiddenException("access_denied"));
        });

        it("throws ForbiddenException 'invalid_token' and rotates nothing when the token does not match", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            await expect(service.refreshTokens(USER.id, "stolen-or-old")).rejects.toThrow(new ForbiddenException("invalid_token"));
            expect(prisma.user.update).not.toHaveBeenCalled();
        });
    });

    describe("logout", () => {
        const signRefresh = (secret = REFRESH_SECRET): string => jwt.sign({ sub: USER.id, email: USER.email }, { secret, expiresIn: "7d" });

        it("clears the stored hash when the presented refresh token is the current one", async () => {
            const refreshToken = signRefresh();
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            await service.logout(refreshToken);

            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.hashedRefreshToken, refreshToken);
            expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: USER.id }, data: { hashedRefreshToken: null } });
        });

        it("keeps the current session when the token is stale (already rotated or replaced by another signin)", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            await service.logout(signRefresh());

            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it.each([
            ["no token", undefined],
            ["a malformed token", "not-a-jwt"],
            ["a token signed with another secret", "other"],
        ])("does nothing and does not throw with %s", async (_label, token) => {
            const presented = token === "other" ? signRefresh(ACCESS_SECRET) : token;

            await expect(service.logout(presented)).resolves.toBeUndefined();

            expect(prisma.user.findUnique).not.toHaveBeenCalled();
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("does nothing when the user no longer exists or is already signed out", async () => {
            prisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...USER, hashedRefreshToken: null });

            await service.logout(signRefresh());
            await service.logout(signRefresh());

            expect(argon2Mock.verify).not.toHaveBeenCalled();
            expect(prisma.user.update).not.toHaveBeenCalled();
        });
    });

    describe("verifyUser", () => {
        it("returns the user id and email", async () => {
            prisma.user.findUnique.mockResolvedValue({ id: USER.id, email: USER.email });

            await expect(service.verifyUser(USER.id)).resolves.toEqual({ userId: USER.id, email: USER.email });
        });

        it("throws ForbiddenException 'user_not_found' for a deleted user", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.verifyUser(USER.id)).rejects.toThrow(new ForbiddenException("user_not_found"));
        });
    });

    describe("updateRefreshToken", () => {
        it("stores an argon2id hash with the hardened cost parameters", async () => {
            await service.updateRefreshToken(USER.id, "raw-refresh-token");

            expect(argon2Mock.hash).toHaveBeenCalledWith("raw-refresh-token", { memoryCost: 65536, parallelism: 1, timeCost: 3, type: argon2.argon2id });
            expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: USER.id }, data: { hashedRefreshToken: "argon2(raw-refresh-token)" } });
        });
    });
});
