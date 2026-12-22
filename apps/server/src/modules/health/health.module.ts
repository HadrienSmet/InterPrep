import { Module } from "@nestjs/common";

import { RedisProvider } from "../files/redis.provider";
import { PrismaModule } from "../prisma";

import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";

@Module({
	imports: [PrismaModule],
	controllers: [HealthController],
	providers: [HealthService, RedisProvider],
})
export class HealthModule {}
