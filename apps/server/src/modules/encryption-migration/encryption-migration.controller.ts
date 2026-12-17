import { Body, Controller, HttpCode, Post, UseGuards } from "@nestjs/common";

import { JwtAuthGuard, UserId } from "src/common";

import { MigrateEncryptedFieldsDto } from "./dto";
import { EncryptionMigrationService } from "./encryption-migration.service";

/** One-off migration of legacy plaintext fields to client-side encrypted envelopes (docs/security-and-encryption.md) */
@Controller("encryption-migration")
@UseGuards(JwtAuthGuard)
export class EncryptionMigrationController {
	constructor(private readonly service: EncryptionMigrationService) {}

	@Post("batch")
	@HttpCode(200)
	async migrate(@Body() dto: MigrateEncryptedFieldsDto, @UserId() userId: string) {
		return this.service.migrate(userId, dto);
	}
}
