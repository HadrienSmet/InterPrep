import { BadRequestException, Injectable, ForbiddenException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";
import { randomBytes } from "crypto";

import { sleep } from "src/common";

import { PrismaService } from "../prisma";

import { SigninDto, SignupDto, UnlockDto } from "./dto";
import { REFRESH_TOKEN_TTL_SECONDS } from "./refresh-token.cookie";

type SignToken = {
    readonly access_token: string;
    readonly refresh_token: string;
};

@Injectable()
export class AuthService {
    constructor(
        private prisma: PrismaService,
        private jwt: JwtService,
    ) { }

    async signup(dto: SignupDto) {
        const alreadyExists = await this.prisma.user.findUnique({
            where: { email: dto.email },
        });

        if (alreadyExists) {
            throw new ForbiddenException("already_exists");
        }

        const cryptoSalt = randomBytes(16).toString("base64");
        const passwordHash = await argon2.hash(dto.password, {
            type: argon2.argon2id,
        });

        const user = await this.prisma.user.create({
            data: {
                cryptoSalt,
                email: dto.email,
                passwordHash,
                role: "user",
            },
        });

        const tokens = await this.generateTokens(user.id, user.email);
        await this.updateRefreshToken(user.id, tokens.refresh_token);

        return {
            ...tokens,
            user: {
                cryptoSalt: user.cryptoSalt,
                email: user.email,
                id: user.id,
            },
        };
    }
    async signin(dto: SigninDto) {
        const user = await this.prisma.user.findUnique({
            where: { email: dto.email },
        });

        if (!user) {
            throw new ForbiddenException("wrong_credentials");
        }

        const isPasswordValid = await argon2.verify(user.passwordHash, dto.password);

        if (!isPasswordValid) {
            await sleep(2000); // Prevent brut force
            throw new ForbiddenException("wrong_credentials");
        }

        const tokens = await this.generateTokens(user.id, user.email);
        await this.updateRefreshToken(user.id, tokens.refresh_token);

        return {
            ...tokens,
            user: {
                cryptoSalt: user.cryptoSalt,
                email: user.email,
                id: user.id,
            },
        };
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
    async unlock(userId: string, dto: UnlockDto) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId }
        });

        if (!user) {
            throw new ForbiddenException("user_not_found");
        }

        const isPasswordValid = await argon2.verify(user.passwordHash, dto.password);
        if (!isPasswordValid) {
            await sleep(2000); // Prevent brut force
            // 400 (not 401/403): the web client's call() would otherwise refresh the token and retry the request
            throw new BadRequestException("wrong_credentials");
        }

        return { isPasswordValid };
    }

    async refreshTokens(userId: string, refreshToken: string) {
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

        const tokens = await this.generateTokens(user.id, user.email);
        await this.updateRefreshToken(user.id, tokens.refresh_token);

        return {
            ...tokens,
            user: {
                cryptoSalt: user.cryptoSalt,
                email: user.email,
                id: user.id,
            },
        };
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
