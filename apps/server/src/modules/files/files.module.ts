import { Module } from "@nestjs/common";

import { PrismaModule } from "../prisma";
import { PresignModule } from "../storage";

import { FilesService } from "./files.service";
import { FilesController } from "./files.controller";
import { RedisProvider } from "./redis.provider";

@Module({
    imports: [PrismaModule, PresignModule],
    controllers: [FilesController],
    providers: [FilesService, RedisProvider],
    exports: [FilesService],
})
export class FilesModule { }
