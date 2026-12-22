// Jest has no mapper for the tsconfig "src/*" alias used by production code: point it to the real module,
// with `sleep` stubbed so the anti brute-force delay doesn't slow the suite down
jest.mock("src/common", () => ({ ...jest.requireActual("src/common"), sleep: jest.fn().mockResolvedValue(undefined) }));
// argon2 is a native, deliberately slow hash: stub it and assert how it is used instead
jest.mock("argon2", () => ({ argon2id: 2, hash: jest.fn(), verify: jest.fn() }));

import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";

import { sleep } from "src/common";

import { asPrismaService, createPrismaMock, PrismaMock } from "../../test-utils/prisma.mock";

import { AuthService, DEFAULT_KDF_PARAMS } from "./auth.service";

const ACCESS_SECRET = "access-secret";
const REFRESH_SECRET = "refresh-secret";
const USER = {
    id: "user-1",
    email: "interpreter@test.dev",
    kdfVersion: 1,
    passwordHash: "hashed-password",
    hashedRefreshToken: "hashed-refresh-token",
    cryptoSalt: "salt-b64",
    role: "user",
};
const CREDENTIALS = { email: USER.email, password: "Str0ng!Pass" };

// v2 wire formats (plan key-management §4.7)
const AUTH_KEY = Buffer.alloc(32, 1).toString("base64");
const RECOVERY_AUTH = Buffer.alloc(32, 2).toString("base64");
const KDF_SALT = Buffer.alloc(16, 3).toString("base64");
const WRAPPED_DEK = `dek:v1:${"A".repeat(80)}`;
const WRAPPED_DEK_RECOVERY = `dek:v1:${"B".repeat(80)}`;
const KDF_PARAMS = { algo: "argon2id" as const, memoryKiB: 65536, iterations: 3, parallelism: 1 };
const RECOVERY_KEY_CREATED_AT = new Date("2026-12-01T10:00:00.000Z");
const V2_USER = {
    ...USER,
    authKeyHash: "hashed-auth-key",
    kdfParams: KDF_PARAMS,
    kdfSalt: KDF_SALT,
    kdfVersion: 2,
    passwordHash: null,
    recoveryAuthHash: "hashed-recovery-auth",
    recoveryKeyCreatedAt: RECOVERY_KEY_CREATED_AT,
    wrappedDek: WRAPPED_DEK,
    wrappedDekRecovery: WRAPPED_DEK_RECOVERY,
};
const SIGNUP_BODY = {
    email: USER.email,
    authKey: AUTH_KEY,
    kdfSalt: KDF_SALT,
    kdfParams: KDF_PARAMS,
    wrappedDek: WRAPPED_DEK,
    recoveryAuth: RECOVERY_AUTH,
    wrappedDekRecovery: WRAPPED_DEK_RECOVERY,
};
const { email: _email, ...V2_KEYS } = SIGNUP_BODY;
const UPGRADE_BODY = { ...V2_KEYS, password: CREDENTIALS.password };
const V2_SESSION_USER = {
    id: USER.id,
    email: USER.email,
    cryptoSalt: USER.cryptoSalt,
    kdfVersion: 2,
    kdfSalt: KDF_SALT,
    kdfParams: KDF_PARAMS,
    recoveryKeyCreatedAt: RECOVERY_KEY_CREATED_AT,
};
const LEGACY_SESSION_USER = { id: USER.id, email: USER.email, cryptoSalt: USER.cryptoSalt, kdfVersion: 1 };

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

    describe("prelogin", () => {
        it("answers only the version for a legacy account", async () => {
            prisma.user.findUnique.mockResolvedValue({ kdfVersion: 1, kdfSalt: null, kdfParams: null });

            await expect(service.prelogin({ email: USER.email })).resolves.toEqual({ kdfVersion: 1 });
            expect(prisma.user.findUnique).toHaveBeenCalledWith({
                where: { email: USER.email },
                select: { kdfParams: true, kdfSalt: true, kdfVersion: true },
            });
        });

        it("answers the stored salt and parameters for a v2 account", async () => {
            prisma.user.findUnique.mockResolvedValue({ kdfVersion: 2, kdfSalt: KDF_SALT, kdfParams: KDF_PARAMS });

            await expect(service.prelogin({ email: USER.email })).resolves.toEqual({ kdfVersion: 2, kdfSalt: KDF_SALT, kdfParams: KDF_PARAMS });
        });

        it("answers a fake v2 account with default parameters for an unknown email", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            const answer = await service.prelogin({ email: "nobody@test.dev" });

            expect(answer).toEqual({ kdfVersion: 2, kdfSalt: expect.stringMatching(/^[A-Za-z0-9+/]{22}==$/), kdfParams: DEFAULT_KDF_PARAMS });
            expect(DEFAULT_KDF_PARAMS).toEqual({ algo: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 });
        });

        it("gives a stable fake salt per email, distinct between emails and depending on JWT_SECRET", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            const first = await service.prelogin({ email: "nobody@test.dev" });
            const again = await service.prelogin({ email: "nobody@test.dev" });
            const other = await service.prelogin({ email: "someone@test.dev" });
            process.env.JWT_SECRET = "another-secret";
            const otherSecret = await service.prelogin({ email: "nobody@test.dev" });

            expect(again.kdfSalt).toBe(first.kdfSalt);
            expect(other.kdfSalt).not.toBe(first.kdfSalt);
            expect(otherSecret.kdfSalt).not.toBe(first.kdfSalt);
        });
    });

    describe("signup", () => {
        it("creates a v2 user storing only argon2id hashes of the secrets, the wrapped keys and a legacy crypto salt", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...data, id: USER.id }));

            const result = await service.signup(SIGNUP_BODY);

            expect(argon2Mock.hash).toHaveBeenCalledWith(AUTH_KEY, { type: argon2.argon2id });
            expect(argon2Mock.hash).toHaveBeenCalledWith(RECOVERY_AUTH, { type: argon2.argon2id });
            const { data } = prisma.user.create.mock.calls[0][0] as { data: Record<string, unknown> };
            expect(data).toEqual({
                authKeyHash: `argon2(${AUTH_KEY})`,
                cryptoSalt: expect.any(String),
                email: USER.email,
                kdfParams: KDF_PARAMS,
                kdfSalt: KDF_SALT,
                kdfVersion: 2,
                passwordHash: null,
                recoveryAuthHash: `argon2(${RECOVERY_AUTH})`,
                recoveryKeyCreatedAt: expect.any(Date),
                role: "user",
                wrappedDek: WRAPPED_DEK,
                wrappedDekRecovery: WRAPPED_DEK_RECOVERY,
            });
            expect(Object.values(data)).not.toContain(AUTH_KEY);
            expect(Object.values(data)).not.toContain(RECOVERY_AUTH);
            expect(Buffer.from(data.cryptoSalt as string, "base64")).toHaveLength(16);
            expect(result.user).toEqual({
                ...V2_SESSION_USER,
                cryptoSalt: data.cryptoSalt,
                recoveryKeyCreatedAt: data.recoveryKeyCreatedAt,
                wrappedDek: WRAPPED_DEK,
            });
        });

        it("copies only the known kdfParams fields", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(V2_USER);

            await service.signup({ ...SIGNUP_BODY, kdfParams: { ...KDF_PARAMS, extra: "x" } as never });

            const { data } = prisma.user.create.mock.calls[0][0] as { data: Record<string, unknown> };
            expect(data.kdfParams).toEqual(KDF_PARAMS);
        });

        it("returns tokens and stores only a hash of the refresh token", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(V2_USER);

            const result = await service.signup(SIGNUP_BODY);

            expect(result.access_token).toEqual(expect.any(String));
            expect(prisma.user.update).toHaveBeenCalledWith({
                where: { id: USER.id },
                data: { hashedRefreshToken: `argon2(${result.refresh_token})` },
            });
        });

        it("never returns the stored hashes nor the recovery-wrapped key", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            prisma.user.create.mockResolvedValue(V2_USER);

            const serialized = JSON.stringify(await service.signup(SIGNUP_BODY));

            expect(serialized).not.toContain(V2_USER.authKeyHash);
            expect(serialized).not.toContain(V2_USER.recoveryAuthHash);
            expect(serialized).not.toContain(WRAPPED_DEK_RECOVERY);
        });

        it("throws ForbiddenException 'already_exists' and creates nothing when the email is taken", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);

            await expect(service.signup(SIGNUP_BODY)).rejects.toThrow(new ForbiddenException("already_exists"));
            expect(prisma.user.create).not.toHaveBeenCalled();
        });
    });

    describe("signin", () => {
        it("signs a v2 account in with its authKey and returns the wrapped data key", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.signin({ email: USER.email, authKey: AUTH_KEY });

            expect(argon2Mock.verify).toHaveBeenCalledWith(V2_USER.authKeyHash, AUTH_KEY);
            expect(result.user).toEqual({ ...V2_SESSION_USER, wrappedDek: WRAPPED_DEK });
            expect(JSON.stringify(result)).not.toContain(WRAPPED_DEK_RECOVERY);
            expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { hashedRefreshToken: `argon2(${result.refresh_token})` } }));
        });

        it.each([
            ["a wrong authKey", { email: USER.email, authKey: AUTH_KEY }, false],
            ["a password", { email: USER.email, password: CREDENTIALS.password }, true],
            ["a password next to the authKey", { email: USER.email, authKey: AUTH_KEY, password: CREDENTIALS.password }, true],
        ])("refuses a v2 account signing in with %s: 403 'wrong_credentials' after a delay", async (_label, body, isHashMatching) => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(isHashMatching);

            await expect(service.signin(body)).rejects.toThrow(new ForbiddenException("wrong_credentials"));
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("signs a legacy account in with its password, unchanged (no KDF fields, no wrapped key)", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.signin(CREDENTIALS);

            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.passwordHash, CREDENTIALS.password);
            expect(result.user).toEqual(LEGACY_SESSION_USER);
            expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { hashedRefreshToken: `argon2(${result.refresh_token})` } }));
        });

        it("refuses a legacy account signing in with an authKey only, after one dummy argon2 verification", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.signin({ email: USER.email, authKey: AUTH_KEY })).rejects.toThrow(new ForbiddenException("wrong_credentials"));
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(argon2Mock.verify).not.toHaveBeenCalledWith(USER.passwordHash, expect.anything());
            expect(sleepMock).toHaveBeenCalledWith(2000);
        });

        it("throws ForbiddenException 'wrong_credentials' after a delay and one dummy argon2 verification when the email is unknown", async () => {
            prisma.user.findUnique.mockResolvedValue(null);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.signin(CREDENTIALS)).rejects.toThrow(new ForbiddenException("wrong_credentials"));
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(argon2Mock.verify).toHaveBeenCalledWith(expect.stringMatching(/^argon2\(/), CREDENTIALS.password);
            expect(sleepMock).toHaveBeenCalledWith(2000);
        });

        it("throws ForbiddenException 'wrong_credentials' after a delay when the password is wrong", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            await expect(service.signin(CREDENTIALS)).rejects.toThrow(new ForbiddenException("wrong_credentials"));
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });
    });

    describe("upgrade", () => {
        it("re-checks the legacy password, then compare-and-swaps every v2 column and keeps passwordHash", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            prisma.user.updateMany.mockResolvedValue({ count: 1 });
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.upgrade(USER.id, UPGRADE_BODY)).resolves.toEqual({ kdfVersion: 2 });

            expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: USER.id } });
            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.passwordHash, CREDENTIALS.password);
            expect(prisma.user.updateMany).toHaveBeenCalledWith({
                where: { id: USER.id, kdfVersion: 1 },
                data: {
                    authKeyHash: `argon2(${AUTH_KEY})`,
                    kdfParams: KDF_PARAMS,
                    kdfSalt: KDF_SALT,
                    kdfVersion: 2,
                    recoveryAuthHash: `argon2(${RECOVERY_AUTH})`,
                    recoveryKeyCreatedAt: expect.any(Date),
                    wrappedDek: WRAPPED_DEK,
                    wrappedDekRecovery: WRAPPED_DEK_RECOVERY,
                },
            });
            // passwordHash untouched (rollback, plan D11); the password itself is never stored
            const { data } = prisma.user.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
            expect(data).not.toHaveProperty("passwordHash");
            expect(Object.values(data)).not.toContain(CREDENTIALS.password);
        });

        it("rejects a wrong password with 400 'wrong_credentials' after a delay and writes nothing", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(false);

            const upgrading = service.upgrade(USER.id, UPGRADE_BODY);

            await expect(upgrading).rejects.toBeInstanceOf(BadRequestException);
            await expect(upgrading).rejects.toThrow("wrong_credentials");
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.updateMany).not.toHaveBeenCalled();
        });

        it("answers 409 'already_upgraded' for a v2 account without writing", async () => {
            prisma.user.findUnique.mockResolvedValue({ ...V2_USER, passwordHash: USER.passwordHash });
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.upgrade(USER.id, UPGRADE_BODY)).rejects.toThrow(new ConflictException("already_upgraded"));
            expect(prisma.user.updateMany).not.toHaveBeenCalled();
        });

        it("answers 409 'already_upgraded' when a concurrent upgrade won the compare-and-swap", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            prisma.user.updateMany.mockResolvedValue({ count: 0 });
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.upgrade(USER.id, UPGRADE_BODY)).rejects.toThrow(new ConflictException("already_upgraded"));
        });

        it("throws ForbiddenException 'user_not_found' when the user no longer exists", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.upgrade(USER.id, UPGRADE_BODY)).rejects.toThrow(new ForbiddenException("user_not_found"));
        });
    });

    describe("changePassword", () => {
        const NEW_AUTH_KEY = Buffer.alloc(32, 7).toString("base64");
        const NEW_KDF_SALT = Buffer.alloc(16, 8).toString("base64");
        const NEW_WRAPPED_DEK = `dek:v1:${"C".repeat(80)}`;
        const NEW_KDF_PARAMS = { ...KDF_PARAMS, iterations: 4 };
        const BODY = { currentAuthKey: AUTH_KEY, authKey: NEW_AUTH_KEY, kdfSalt: NEW_KDF_SALT, kdfParams: NEW_KDF_PARAMS, wrappedDek: NEW_WRAPPED_DEK };

        it("verifies the current authKey, writes the new password material, clears passwordHash and rotates the refresh hash", async () => {
            prisma.user.findUnique.mockResolvedValue({ ...V2_USER, passwordHash: "kept-for-rollback" });
            prisma.user.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...V2_USER, ...data }));
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.changePassword(USER.id, { ...BODY, kdfParams: { ...NEW_KDF_PARAMS, extra: "x" } as never });

            expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: USER.id } });
            expect(argon2Mock.verify).toHaveBeenCalledWith(V2_USER.authKeyHash, AUTH_KEY);
            expect(prisma.user.update).toHaveBeenNthCalledWith(1, {
                where: { id: USER.id },
                data: {
                    authKeyHash: `argon2(${NEW_AUTH_KEY})`,
                    kdfParams: NEW_KDF_PARAMS,
                    kdfSalt: NEW_KDF_SALT,
                    passwordHash: null,
                    wrappedDek: NEW_WRAPPED_DEK,
                },
            });
            // The data key does not change: recovery material untouched
            const { data } = prisma.user.update.mock.calls[0][0] as { data: Record<string, unknown> };
            expect(data).not.toHaveProperty("recoveryAuthHash");
            expect(data).not.toHaveProperty("wrappedDekRecovery");
            expect(data).not.toHaveProperty("recoveryKeyCreatedAt");
            expect(prisma.user.update).toHaveBeenNthCalledWith(2, { where: { id: USER.id }, data: { hashedRefreshToken: `argon2(${result.refresh_token})` } });
            expect(result.user).toEqual({ ...V2_SESSION_USER, kdfSalt: NEW_KDF_SALT, kdfParams: NEW_KDF_PARAMS });
            expect(JSON.stringify(result)).not.toContain("dek:v1:");
        });

        it("rejects a wrong current authKey with 400 'wrong_credentials' after a delay and writes nothing", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(false);

            const changing = service.changePassword(USER.id, BODY);

            await expect(changing).rejects.toBeInstanceOf(BadRequestException);
            await expect(changing).rejects.toThrow("wrong_credentials");
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("answers 409 'account_not_upgraded' for a legacy account without writing", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.changePassword(USER.id, BODY)).rejects.toThrow(new ConflictException("account_not_upgraded"));
            expect(argon2Mock.verify).not.toHaveBeenCalled();
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("throws ForbiddenException 'user_not_found' when the user no longer exists", async () => {
            prisma.user.findUnique.mockResolvedValue(null);

            await expect(service.changePassword(USER.id, BODY)).rejects.toThrow(new ForbiddenException("user_not_found"));
        });
    });

    describe("replaceRecoveryKey", () => {
        const NEW_RECOVERY_AUTH = Buffer.alloc(32, 9).toString("base64");
        const NEW_WRAPPED_DEK_RECOVERY = `dek:v1:${"D".repeat(80)}`;
        const BODY = { authKey: AUTH_KEY, recoveryAuth: NEW_RECOVERY_AUTH, wrappedDekRecovery: NEW_WRAPPED_DEK_RECOVERY };

        it("verifies the authKey, then stores the new recovery hash, wrapped key and creation date", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.replaceRecoveryKey(USER.id, BODY);

            expect(argon2Mock.verify).toHaveBeenCalledWith(V2_USER.authKeyHash, AUTH_KEY);
            expect(prisma.user.update).toHaveBeenCalledTimes(1);
            expect(prisma.user.update).toHaveBeenCalledWith({
                where: { id: USER.id },
                data: {
                    recoveryAuthHash: `argon2(${NEW_RECOVERY_AUTH})`,
                    recoveryKeyCreatedAt: result.recoveryKeyCreatedAt,
                    wrappedDekRecovery: NEW_WRAPPED_DEK_RECOVERY,
                },
            });
            expect(result).toEqual({ recoveryKeyCreatedAt: expect.any(Date) });
            expect(result.recoveryKeyCreatedAt.getTime()).toBeGreaterThan(RECOVERY_KEY_CREATED_AT.getTime());
        });

        it("rejects a wrong authKey with 400 'wrong_credentials' after a delay and writes nothing", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(false);

            const replacing = service.replaceRecoveryKey(USER.id, BODY);

            await expect(replacing).rejects.toBeInstanceOf(BadRequestException);
            await expect(replacing).rejects.toThrow("wrong_credentials");
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("answers 409 'account_not_upgraded' for a legacy account", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);

            await expect(service.replaceRecoveryKey(USER.id, BODY)).rejects.toThrow(new ConflictException("account_not_upgraded"));
            expect(prisma.user.update).not.toHaveBeenCalled();
        });
    });

    describe("startRecovery", () => {
        const BODY = { email: USER.email, recoveryAuth: RECOVERY_AUTH };

        it("returns the recovery-wrapped data key when the recoveryAuth matches, and nothing else", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.startRecovery(BODY)).resolves.toEqual({ wrappedDekRecovery: WRAPPED_DEK_RECOVERY });
            expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: USER.email } });
            expect(argon2Mock.verify).toHaveBeenCalledWith(V2_USER.recoveryAuthHash, RECOVERY_AUTH);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it.each([
            ["an unknown email", null, true],
            ["a legacy account", USER, true],
            ["a wrong recovery key", V2_USER, false],
        ])("answers the same 403 'recovery_failed' after the same delay for %s", async (_label, user, isHashMatching) => {
            prisma.user.findUnique.mockResolvedValue(user);
            argon2Mock.verify.mockResolvedValue(isHashMatching);

            await expect(service.startRecovery(BODY)).rejects.toThrow(new ForbiddenException("recovery_failed"));
            // One argon2 verification on every path (a dummy hash when there is none): same timing
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(argon2Mock.verify).toHaveBeenCalledWith(expect.any(String), RECOVERY_AUTH);
            expect(sleepMock).toHaveBeenCalledTimes(1);
            expect(sleepMock).toHaveBeenCalledWith(2000);
        });
    });

    describe("completeRecovery", () => {
        const NEW_AUTH_KEY = Buffer.alloc(32, 7).toString("base64");
        const NEW_KDF_SALT = Buffer.alloc(16, 8).toString("base64");
        const NEW_WRAPPED_DEK = `dek:v1:${"C".repeat(80)}`;
        const NEW_RECOVERY_AUTH = Buffer.alloc(32, 9).toString("base64");
        const NEW_WRAPPED_DEK_RECOVERY = `dek:v1:${"D".repeat(80)}`;
        const BODY = {
            email: USER.email,
            recoveryAuth: RECOVERY_AUTH,
            authKey: NEW_AUTH_KEY,
            kdfSalt: NEW_KDF_SALT,
            kdfParams: KDF_PARAMS,
            wrappedDek: NEW_WRAPPED_DEK,
            newRecoveryAuth: NEW_RECOVERY_AUTH,
            newWrappedDekRecovery: NEW_WRAPPED_DEK_RECOVERY,
        };

        it("re-verifies the recoveryAuth, compare-and-swaps every key column and issues a session with the new wrapped key", async () => {
            prisma.user.findUnique.mockResolvedValue({ ...V2_USER, passwordHash: "kept-for-rollback" });
            prisma.user.updateMany.mockResolvedValue({ count: 1 });
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.completeRecovery(BODY);

            expect(argon2Mock.verify).toHaveBeenCalledWith(V2_USER.recoveryAuthHash, RECOVERY_AUTH);
            expect(prisma.user.updateMany).toHaveBeenCalledWith({
                where: { id: USER.id, kdfVersion: 2, recoveryAuthHash: V2_USER.recoveryAuthHash },
                data: {
                    authKeyHash: `argon2(${NEW_AUTH_KEY})`,
                    kdfParams: KDF_PARAMS,
                    kdfSalt: NEW_KDF_SALT,
                    passwordHash: null,
                    recoveryAuthHash: `argon2(${NEW_RECOVERY_AUTH})`,
                    recoveryKeyCreatedAt: expect.any(Date),
                    wrappedDek: NEW_WRAPPED_DEK,
                    wrappedDekRecovery: NEW_WRAPPED_DEK_RECOVERY,
                },
            });
            const { data } = prisma.user.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
            expect(Object.values(data)).not.toContain(NEW_AUTH_KEY);
            expect(Object.values(data)).not.toContain(NEW_RECOVERY_AUTH);
            // New refresh hash stored: the previous refresh token is revoked
            expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: USER.id }, data: { hashedRefreshToken: `argon2(${result.refresh_token})` } });
            expect(result.user).toEqual({
                ...V2_SESSION_USER,
                kdfSalt: NEW_KDF_SALT,
                recoveryKeyCreatedAt: data.recoveryKeyCreatedAt,
                wrappedDek: NEW_WRAPPED_DEK,
            });
            expect(JSON.stringify(result)).not.toContain(NEW_WRAPPED_DEK_RECOVERY);
        });

        it.each([
            ["an unknown email", null, true],
            ["a legacy account", USER, true],
            ["a wrong recovery key", V2_USER, false],
        ])("answers 403 'recovery_failed' after the delay and writes nothing for %s", async (_label, user, isHashMatching) => {
            prisma.user.findUnique.mockResolvedValue(user);
            argon2Mock.verify.mockResolvedValue(isHashMatching);

            await expect(service.completeRecovery(BODY)).rejects.toThrow(new ForbiddenException("recovery_failed"));
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(argon2Mock.verify).toHaveBeenCalledWith(expect.any(String), RECOVERY_AUTH);
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.updateMany).not.toHaveBeenCalled();
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("refuses to re-register the used recovery key: same 403 'recovery_failed' after the delay, before any write", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.completeRecovery({ ...BODY, newRecoveryAuth: RECOVERY_AUTH })).rejects.toThrow(new ForbiddenException("recovery_failed"));
            expect(argon2Mock.verify).toHaveBeenCalledTimes(1);
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(argon2Mock.hash).not.toHaveBeenCalledWith(RECOVERY_AUTH, expect.anything());
            expect(prisma.user.updateMany).not.toHaveBeenCalled();
            expect(prisma.user.update).not.toHaveBeenCalled();
        });

        it("answers the same 403 'recovery_failed' after the delay, without a session, when a concurrent recovery won the compare-and-swap", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            prisma.user.updateMany.mockResolvedValue({ count: 0 });
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.completeRecovery(BODY)).rejects.toThrow(new ForbiddenException("recovery_failed"));
            expect(sleepMock).toHaveBeenCalledWith(2000);
            expect(prisma.user.update).not.toHaveBeenCalled();
        });
    });

    describe("unlock", () => {
        it("returns the wrapped data key of a v2 account when the authKey matches", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(true);

            await expect(service.unlock(USER.id, { authKey: AUTH_KEY })).resolves.toEqual({ wrappedDek: WRAPPED_DEK });
            expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: USER.id } });
            expect(argon2Mock.verify).toHaveBeenCalledWith(V2_USER.authKeyHash, AUTH_KEY);
        });

        it.each([
            ["a wrong authKey", { authKey: AUTH_KEY }, false],
            ["a password", { password: CREDENTIALS.password }, true],
        ])("rejects a v2 unlock with %s with 400 'wrong_credentials' after a delay", async (_label, body, isHashMatching) => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(isHashMatching);

            const unlocking = service.unlock(USER.id, body);

            await expect(unlocking).rejects.toBeInstanceOf(BadRequestException);
            await expect(unlocking).rejects.toThrow("wrong_credentials");
            expect(sleepMock).toHaveBeenCalledWith(2000);
        });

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

        it("rejects a legacy unlock with an authKey only", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);

            await expect(service.unlock(USER.id, { authKey: AUTH_KEY })).rejects.toBeInstanceOf(BadRequestException);
            expect(argon2Mock.verify).not.toHaveBeenCalled();
        });
    });

    describe("refreshTokens", () => {
        it("rotates tokens when the refresh token matches the stored hash", async () => {
            prisma.user.findUnique.mockResolvedValue(USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.refreshTokens(USER.id, "raw-refresh-token");

            expect(argon2Mock.verify).toHaveBeenCalledWith(USER.hashedRefreshToken, "raw-refresh-token");
            expect(result.user).toEqual(LEGACY_SESSION_USER);
            expect(prisma.user.update).toHaveBeenCalledWith({
                where: { id: USER.id },
                data: { hashedRefreshToken: `argon2(${result.refresh_token})` },
            });
        });

        it("returns the KDF fields of a v2 account but never its wrapped data key", async () => {
            prisma.user.findUnique.mockResolvedValue(V2_USER);
            argon2Mock.verify.mockResolvedValue(true);

            const result = await service.refreshTokens(USER.id, "raw-refresh-token");

            expect(result.user).toEqual(V2_SESSION_USER);
            expect(JSON.stringify(result)).not.toContain("dek:v1:");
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
