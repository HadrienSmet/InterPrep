import { INestApplication, Provider, Type } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";

import { createValidationPipe } from "../common";

import { JwtStrategy } from "../modules/auth/jwt";
import { RefreshTokenStrategy } from "../modules/auth/refresh-token.strategy";

export const TEST_JWT_SECRET = "test-access-secret";
export const TEST_JWT_REFRESH_SECRET = "test-refresh-secret";

const jwtService = new JwtService();

export const signAccessToken = (userId: string): string => (
    jwtService.sign({ sub: userId, email: `${userId}@test.dev` }, { secret: TEST_JWT_SECRET, expiresIn: "15m" })
);

export const signRefreshToken = (userId: string): string => (
    jwtService.sign({ sub: userId, email: `${userId}@test.dev` }, { secret: TEST_JWT_REFRESH_SECRET, expiresIn: "7d" })
);

/**
 * Boots a real Nest HTTP app around one controller, with the real passport JWT strategies ("jwt" and "jwt-refresh")
 * and the global ValidationPipe from main.ts, so that guards, DTO validation, route params and @UserId() are exercised
 * end to end. Services are expected to be mocks.
 */
export const createHttpTestApp = async (controller: Type<unknown>, providers: Array<Provider>): Promise<INestApplication> => {
    // Strategies read their secret from the environment in their constructor
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_REFRESH_SECRET = TEST_JWT_REFRESH_SECRET;

    const moduleRef = await Test.createTestingModule({
        controllers: [controller],
        providers: [...providers, JwtStrategy, RefreshTokenStrategy],
    }).compile();

    const app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.init();

    return (app);
};
