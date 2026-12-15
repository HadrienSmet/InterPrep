import { Module } from "@nestjs/common";

import { PrismaModule } from "../prisma";

import { PreparationVocabularyController,  } from "./preparation-vocabulary.controller";
import { VocabularyService } from "./vocabulary.service";
import { WorkspaceVocabularyController } from "./workspace-vocabulary.controller";

@Module({
    imports: [PrismaModule],
    controllers: [PreparationVocabularyController, WorkspaceVocabularyController],
    providers: [VocabularyService],
    exports: [VocabularyService],
})
export class VocabularyModule { }
