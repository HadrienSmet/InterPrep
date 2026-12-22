import { BadRequestException, ConflictException, Injectable, ForbiddenException, InternalServerErrorException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { User } from "@prisma/client";
import * as argon2 from "argon2";
import { createHmac, randomBytes } from "crypto";

import { sleep } from "src/common";

import { PrismaService } from "../prisma";

import { KDF_ALGO_ARGON2ID, KdfParamsDto, PreloginDto, SigninDto, SignupDto, UnlockDto, UpgradeDto } from "./dto";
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

        const isSecretValid = user !== null && (
            user.kdfVersion === V2_KDF_VERSION
                // A password is never accepted for a v2 account: the client must not send it anymore
                ? dto.password === undefined && await verifyHash(user.authKeyHash, dto.authKey)
                : await verifyHash(user.passwordHash, dto.password)
        );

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
