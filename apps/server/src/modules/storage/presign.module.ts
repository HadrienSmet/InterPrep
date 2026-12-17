import { Module } from "@nestjs/common";

import { PrismaModule } from "../prisma";

import { PresignController } from "./presign.controller";
import { PresignService } from "./presign.service";

@Module({
    imports: [PrismaModule],
    controllers: [PresignController],
    providers: [PresignService],
    exports: [PresignService],
})
export class PresignModule { }
