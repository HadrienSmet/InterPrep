import { Module } from "@nestjs/common";

import { PrismaModule } from "../prisma";

import { EncryptionMigrationController } from "./encryption-migration.controller";
import { EncryptionMigrationService } from "./encryption-migration.service";

@Module({
	imports: [PrismaModule],
	controllers: [EncryptionMigrationController],
	providers: [EncryptionMigrationService],
})
export class EncryptionMigrationModule {}
