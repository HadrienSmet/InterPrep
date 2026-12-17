import { Module } from "@nestjs/common";

import { PrismaModule } from "../prisma";
import { PresignModule } from "../storage";

import { PreparationsController } from "./preparations.controller";
import { PreparationsService } from "./preparations.service";

@Module({
  imports: [PrismaModule, PresignModule],
  controllers: [PreparationsController],
  providers: [PreparationsService],
})
export class PreparationsModule {}
