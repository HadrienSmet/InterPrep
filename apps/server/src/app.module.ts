import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import {
    AuthModule,
    ColorPanelModule,
    EncryptionMigrationModule,
    FilesModule,
    PreparationsModule,
    PresignModule,
    PrismaModule,
	TranslateModule,
    VocabularyModule,
    WorkspaceModule,
} from "./modules";

@Module({
    imports: [
        AuthModule,
        ColorPanelModule,
        ConfigModule.forRoot(),
        EncryptionMigrationModule,
        FilesModule,
        PreparationsModule,
        PresignModule,
        PrismaModule,
		TranslateModule,
        VocabularyModule,
        WorkspaceModule,
    ],
})
export class AppModule { }
