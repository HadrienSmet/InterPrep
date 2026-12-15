import { Module } from "@nestjs/common";

import { PrismaModule } from "../prisma";
import { PresignModule } from "../storage";

import { WorkspaceService } from "./workspace.service";
import { WorkspaceController } from "./workspace.controller";

@Module({
  imports: [PrismaModule, PresignModule],
  controllers: [WorkspaceController],
  providers: [WorkspaceService],
})
export class WorkspaceModule {}
