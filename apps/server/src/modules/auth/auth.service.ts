import { BadRequestException, ConflictException, Injectable, ForbiddenException, InternalServerErrorException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { User } from "@prisma/client";
import * as argon2 from "argon2";
import { createHmac, randomBytes } from "crypto";

import { sleep } from "src/common";

import { PrismaService } from "../prisma";

import {
    ChangePasswordDto,
    KDF_ALGO_ARGON2ID,
    KdfParamsDto,
    PreloginDto,
    RecoveryCompleteDto,
    RecoveryStartDto,
    ReplaceRecoveryKeyDto,
    SigninDto,
    SignupDto,
    UnlockDto,
    UpgradeDto,
} from "./dto";
import { REFRESH_TOKEN_TTL_SECONDS } from "./refresh-token.cookie";

type SignToken = {
    readonly access_token: string;
    readonly refresh_token: string;
};

export type KdfParams = {
    readonly algo: typeof KDF_ALGO_ARGON2ID;
    readonly memoryKiB: number;
    readonly iterations: number;
    readonly parallelism: number;
};

/** Public user returned with every session. `wrappedDek` only after a proof of the authKey (signin, signup) */
export type SessionUser = {
    readonly id: string;
    readonly email: string;
    readonly cryptoSalt: string;
    readonly kdfVersion: number;
    readonly kdfSalt?: string;
    readonly kdfParams?: KdfParams;
    readonly recoveryKeyCreatedAt?: Date;
    readonly wrappedDek?: string;
};

export type IssuedSession = SignToken & {
    readonly user: SessionUser;
};

export type PreloginResponse = {
    readonly kdfVersion: number;
    readonly kdfSalt?: string;
    readonly kdfParams?: KdfParams;
};

export const LEGACY_KDF_VERSION = 1;
export const V2_KDF_VERSION = 2;

/** Answered to unknown emails, so that prelogin looks like any v2 account (must match the web client's defaults) */
export const DEFAULT_KDF_PARAMS: KdfParams = {
    algo: KDF_ALGO_ARGON2ID,
    iterations: 3,
    memoryKiB: 65536,
    parallelism: 1,
};

const BRUTE_FORCE_DELAY_MS = 2000;

/** Single error of the recovery routes: unknown email, legacy account, wrong key and lost race look the same */
const RECOVERY_FAILED = "recovery_failed";

const toKdfParams = ({ algo, iterations, memoryKiB, parallelism }: KdfParamsDto): KdfParams => ({
    algo,
    iterations,
    memoryKiB,
    parallelism,
});

const toSessionUser = (user: User, shouldIncludeWrappedDek: boolean): SessionUser => {
    const sessionUser: SessionUser = {
        cryptoSalt: user.cryptoSalt,
        email: user.email,
        id: user.id,
        kdfVersion: user.kdfVersion,
    };

    if (user.kdfVersion !== V2_KDF_VERSION) {
        return (sessionUser);
    }

    return {
        ...sessionUser,
        kdfParams: user.kdfParams as KdfParams,
        kdfSalt: user.kdfSalt ?? undefined,
        recoveryKeyCreatedAt: user.recoveryKeyCreatedAt ?? undefined,
        ...(shouldIncludeWrappedDek ? { wrappedDek: user.wrappedDek ?? undefined } : {}),
    };
};

/** argon2.verify that treats a missing hash as a mismatch (v1 / v2 columns are nullable) */
const verifyHash = async (hash: string | null, secret: string | undefined): Promise<boolean> => {
    if (hash === null || secret === undefined) {
        return (false);
    }

    return (argon2.verify(hash, secret));
};

const hashSecret = (secret: string): Promise<string> => (
    argon2.hash(secret, { type: argon2.argon2id })
);

let dummyHashPromise: Promise<string> | null = null;

/**
 * Like `verifyHash`, but runs one argon2 verification even when there is nothing to check (unknown email, wrong
 * account version, missing hash), against a random hash computed once: every failure of the public routes takes
 * the same time, so response timing does not reveal whether an account exists
 */
const verifyHashOrDummy = async (hash: string | null, secret: string | undefined): Promise<boolean> => {
    if (hash !== null && secret !== undefined) {
        return (argon2.verify(hash, secret));
    }

    dummyHashPromise ??= argon2.hash(randomBytes(32), { type: argon2.argon2id });
    await argon2.verify(await dummyHashPromise, secret ?? "");

    return (false);
};

@Injectable()
export class AuthService {
    constructor(
        private prisma: PrismaService,
        private jwt: JwtService,
    ) { }

    /**
     * KDF parameters needed by the browser to derive the authKey before signin. An unknown email gets a fake v2
     * answer with a salt that is deterministic per email, so prelogin is not an account enumeration oracle.
     */
    async prelogin(dto: PreloginDto): Promise<PreloginResponse> {
        const user = await this.prisma.user.findUnique({
            where: { email: dto.email },
            select: { kdfParams: true, kdfSalt: true, kdfVersion: true },
        });

        if (!user) {
            return { kdfParams: DEFAULT_KDF_PARAMS, kdfSalt: this.getFakeKdfSalt(dto.email), kdfVersion: V2_KDF_VERSION };
        }

        if (user.kdfVersion !== V2_KDF_VERSION) {
            return { kdfVersion: user.kdfVersion };
        }

        return {
            kdfParams: user.kdfParams as KdfParams,
            kdfSalt: user.kdfSalt ?? undefined,
            kdfVersion: user.kdfVersion,
        };
    }

    async signup(dto: SignupDto): Promise<IssuedSession> {
        const alreadyExists = await this.prisma.user.findUnique({
            where: { email: dto.email },
        });

        if (alreadyExists) {
            throw new ForbiddenException("already_exists");
        }

        // Legacy salt, unused by v2 accounts: still generated because the column is required
        const cryptoSalt = randomBytes(16).toString("base64");
        const [authKeyHash, recoveryAuthHash] = await Promise.all([
            hashSecret(dto.authKey),
            hashSecret(dto.recoveryAuth),
        ]);

        const user = await this.prisma.user.create({
            data: {
                authKeyHash,
                cryptoSalt,
                email: dto.email,
                kdfParams: toKdfParams(dto.kdfParams),
                kdfSalt: dto.kdfSalt,
                kdfVersion: V2_KDF_VERSION,
                passwordHash: null,
                recoveryAuthHash,
                recoveryKeyCreatedAt: new Date(),
                role: "user",
                wrappedDek: dto.wrappedDek,
                wrappedDekRecovery: dto.wrappedDekRecovery,
            },
        });

        return (this.issueSession(user, true));
    }

    /**
     * v2 accounts prove the authKey, legacy accounts the password. Every failure (unknown email, wrong secret,
     * secret of the wrong account version) answers the same 403 after the same delay
     */
    async signin(dto: SigninDto): Promise<IssuedSession> {
        const user = await this.prisma.user.findUnique({
            where: { email: dto.email },
        });

        const isV2 = user?.kdfVersion === V2_KDF_VERSION;
        const isSecretMatching = await verifyHashOrDummy(
            (isV2 ? user?.authKeyHash : user?.passwordHash) ?? null,
            isV2 ? dto.authKey : dto.password,
        );
        // A password is never accepted for a v2 account: the client must not send it anymore
        const isSecretValid = user !== null && isSecretMatching && (!isV2 || dto.password === undefined);

        if (!user || !isSecretValid) {
            await sleep(BRUTE_FORCE_DELAY_MS); // Prevent brut force
            throw new ForbiddenException("wrong_credentials");
        }

        return (this.issueSession(user, true));
    }

    /**
     * Last request that carries the legacy password: re-checked so that a stolen access token cannot replace the
     * wrapped keys. Compare-and-swap on `kdfVersion = 1`; `passwordHash` is kept (rollback, plan D11)
     */
    async upgrade(userId: string, dto: UpgradeDto): Promise<{ readonly kdfVersion: number }> {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new ForbiddenException("user_not_found");
        }

        if (user.kdfVersion !== LEGACY_KDF_VERSION) {
            throw new ConflictException("already_upgraded");
        }

        const isPasswordValid = await verifyHash(user.passwordHash, dto.password);
        if (!isPasswordValid) {
            await sleep(BRUTE_FORCE_DELAY_MS); // Prevent brut force
            // 400 (not 401/403): the web client's call() would otherwise refresh the token and retry the request
            throw new BadRequestException("wrong_credentials");
        }

        const [authKeyHash, recoveryAuthHash] = await Promise.all([
            hashSecret(dto.authKey),
            hashSecret(dto.recoveryAuth),
        ]);

        const { count } = await this.prisma.user.updateMany({
            where: { id: userId, kdfVersion: LEGACY_KDF_VERSION },
            data: {
                authKeyHash,
                kdfParams: toKdfParams(dto.kdfParams),
                kdfSalt: dto.kdfSalt,
                kdfVersion: V2_KDF_VERSION,
                recoveryAuthHash,
                recoveryKeyCreatedAt: new Date(),
                wrappedDek: dto.wrappedDek,
                wrappedDekRecovery: dto.wrappedDekRecovery,
            },
        });

        if (count === 0) {
            throw new ConflictException("already_upgraded");
        }

        return { kdfVersion: V2_KDF_VERSION };
    }

    /**
     * Re-wraps the same data key under a new password: recovery columns are untouched. Issuing the new session
     * replaces the stored refresh token hash, so the previous refresh token stops working
     */
    async changePassword(userId: string, dto: ChangePasswordDto): Promise<IssuedSession> {
        const user = await this.getUpgradedUserOrThrow(userId, dto.currentAuthKey);
        const authKeyHash = await hashSecret(dto.authKey);

        const updatedUser = await this.prisma.user.update({
            where: { id: user.id },
            data: {
                authKeyHash,
                kdfParams: toKdfParams(dto.kdfParams),
                kdfSalt: dto.kdfSalt,
                passwordHash: null,
                wrappedDek: dto.wrappedDek,
            },
        });

        return (this.issueSession(updatedUser, false));
    }

    async replaceRecoveryKey(userId: string, dto: ReplaceRecoveryKeyDto): Promise<{ readonly recoveryKeyCreatedAt: Date }> {
        const user = await this.getUpgradedUserOrThrow(userId, dto.authKey);
        const recoveryAuthHash = await hashSecret(dto.recoveryAuth);
        const recoveryKeyCreatedAt = new Date();

        await this.prisma.user.update({
            where: { id: user.id },
            data: {
                recoveryAuthHash,
                recoveryKeyCreatedAt,
                wrappedDekRecovery: dto.wrappedDekRecovery,
            },
        });

        return { recoveryKeyCreatedAt };
    }

    /** Gives the recovery-wrapped data key to whoever proves the recovery key. Every failure is the same 403 */
    async startRecovery(dto: RecoveryStartDto): Promise<{ readonly wrappedDekRecovery: string }> {
        const user = await this.getRecoverableUserOrThrow(dto.email, dto.recoveryAuth);

        return { wrappedDekRecovery: user.wrappedDekRecovery as string };
    }

    /**
     * Sets the new password material and replaces the used recovery key. Compare-and-swap on the recovery hash
     * that was verified: a concurrent recovery (or recovery key regeneration) makes this one fail
     */
    async completeRecovery(dto: RecoveryCompleteDto): Promise<IssuedSession> {
        const user = await this.getRecoverableUserOrThrow(dto.email, dto.recoveryAuth);

        // The used recovery key must be replaced by a new one, not re-registered
        if (dto.newRecoveryAuth === dto.recoveryAuth) {
            await sleep(BRUTE_FORCE_DELAY_MS);
            throw new ForbiddenException(RECOVERY_FAILED);
        }

        const [authKeyHash, recoveryAuthHash] = await Promise.all([
            hashSecret(dto.authKey),
            hashSecret(dto.newRecoveryAuth),
        ]);

        const data = {
            authKeyHash,
            kdfParams: toKdfParams(dto.kdfParams),
            kdfSalt: dto.kdfSalt,
            passwordHash: null,
            recoveryAuthHash,
            recoveryKeyCreatedAt: new Date(),
            wrappedDek: dto.wrappedDek,
            wrappedDekRecovery: dto.newWrappedDekRecovery,
        };

        const { count } = await this.prisma.user.updateMany({
            where: { id: user.id, kdfVersion: V2_KDF_VERSION, recoveryAuthHash: user.recoveryAuthHash },
            data,
        });

        if (count === 0) {
            await sleep(BRUTE_FORCE_DELAY_MS);
            throw new ForbiddenException(RECOVERY_FAILED);
        }

        return (this.issueSession({ ...user, ...data }, true));
    }

	async verifyUser(userId: string) {
		const user = await this.prisma.user.findUnique({
			where: { id: userId },
			select: { id: true, email: true },
		});

		if (!user) {
			throw new ForbiddenException("user_not_found");
		}

		return {
			userId: user.id,
			email: user.email,
		};
	}
    /** v2: proves the authKey and returns the wrapped data key; v1: verifies the password, as before */
    async unlock(userId: string, dto: UnlockDto): Promise<{ readonly wrappedDek: string } | { readonly isPasswordValid: boolean }> {
        const user = await this.prisma.user.findUnique({
            where: { id: userId }
        });

        if (!user) {
            throw new ForbiddenException("user_not_found");
        }

        const isV2 = user.kdfVersion === V2_KDF_VERSION;
        const isSecretValid = isV2
            ? dto.password === undefined && await verifyHash(user.authKeyHash, dto.authKey)
            : await verifyHash(user.passwordHash, dto.password);

        if (!isSecretValid) {
            await sleep(BRUTE_FORCE_DELAY_MS); // Prevent brut force
            // 400 (not 401/403): the web client's call() would otherwise refresh the token and retry the request
            throw new BadRequestException("wrong_credentials");
        }

        if (isV2) {
            return { wrappedDek: user.wrappedDek as string };
        }

        return { isPasswordValid: isSecretValid };
    }

    async refreshTokens(userId: string, refreshToken: string): Promise<IssuedSession> {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user || !user.hashedRefreshToken) {
            throw new ForbiddenException("access_denied");
        }

        const tokenMatches = await argon2.verify(
            user.hashedRefreshToken,
            refreshToken
        );

        if (!tokenMatches) {
            throw new ForbiddenException("invalid_token");
        }

        // No wrappedDek on refresh: it is only given to whoever proves the authKey (plan D9)
        return (this.issueSession(user, false));
    }

    /**
     * Revokes the stored refresh token hash, but only when the presented token is the current one: a stale token
     * (already rotated, or replaced by a signin elsewhere) must not end another session. Never throws: logout is
     * idempotent and the controller always clears the cookie.
     */
    async logout(refreshToken: string | undefined): Promise<void> {
        if (!refreshToken) {
            return;
        }

        let userId: string;
        try {
            const payload = await this.jwt.verifyAsync<{ sub: string }>(refreshToken, {
                secret: process.env.JWT_REFRESH_SECRET,
            });
            userId = payload.sub;
        } catch {
            return;
        }

        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user || !user.hashedRefreshToken) {
            return;
        }

        const isCurrentToken = await argon2.verify(user.hashedRefreshToken, refreshToken);
        if (!isCurrentToken) {
            return;
        }

        await this.prisma.user.update({
            where: { id: userId },
            data: { hashedRefreshToken: null },
        });
    }

    async updateRefreshToken(userId: string, refreshToken: string) {
        const hash = await argon2.hash(refreshToken, {
            memoryCost: 65536, // 64 MB
            parallelism: 1,
            timeCost: 3,
            type: argon2.argon2id,
        });

        await this.prisma.user.update({
            where: { id: userId },
            data: { hashedRefreshToken: hash },
        });
    }
    /** v2 user of the access token whose authKey matches; wrong key → 400 (not 401/403, see `call()`) after the delay */
    private async getUpgradedUserOrThrow(userId: string, authKey: string): Promise<User> {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new ForbiddenException("user_not_found");
        }

        if (user.kdfVersion !== V2_KDF_VERSION) {
            throw new ConflictException("account_not_upgraded");
        }

        const isAuthKeyValid = await verifyHash(user.authKeyHash, authKey);
        if (!isAuthKeyValid) {
            await sleep(BRUTE_FORCE_DELAY_MS); // Prevent brut force
            throw new BadRequestException("wrong_credentials");
        }

        return (user);
    }

    /** Unknown email, legacy account and wrong recovery key are indistinguishable: same 403 after the same delay */
    private async getRecoverableUserOrThrow(email: string, recoveryAuth: string): Promise<User> {
        const user = await this.prisma.user.findUnique({
            where: { email },
        });

        const isRecoveryAuthValid = await verifyHashOrDummy(
            user?.kdfVersion === V2_KDF_VERSION ? user.recoveryAuthHash : null,
            recoveryAuth,
        );

        if (!user || !isRecoveryAuthValid) {
            await sleep(BRUTE_FORCE_DELAY_MS); // Prevent brut force
            throw new ForbiddenException(RECOVERY_FAILED);
        }

        return (user);
    }

    private async issueSession(user: User, shouldIncludeWrappedDek: boolean): Promise<IssuedSession> {
        const tokens = await this.generateTokens(user.id, user.email);
        await this.updateRefreshToken(user.id, tokens.refresh_token);

        return {
            ...tokens,
            user: toSessionUser(user, shouldIncludeWrappedDek),
        };
    }

    /** First 16 bytes of HMAC-SHA256(HMAC-SHA256(JWT_SECRET, "leonor/prelogin"), email): stable per email, secret-dependent */
    private getFakeKdfSalt(email: string): string {
        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) {
            throw new InternalServerErrorException();
        }

        const preloginKey = createHmac("sha256", jwtSecret).update("leonor/prelogin").digest();

        return (createHmac("sha256", preloginKey).update(email).digest().subarray(0, 16).toString("base64"));
    }

    async generateTokens(userId: string, email: string): Promise<SignToken> {
        const payload = { sub: userId, email };

        const [access_token, refresh_token] = await Promise.all([
            this.jwt.signAsync(payload, {
                expiresIn: "15m",
                secret: process.env.JWT_SECRET,
            }),
            this.jwt.signAsync(payload, {
                expiresIn: REFRESH_TOKEN_TTL_SECONDS,
                secret: process.env.JWT_REFRESH_SECRET,
            }),
        ]);

        return { access_token, refresh_token };
    }
}
