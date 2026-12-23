import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import {
    AuthModule,
    ColorPanelModule,
    FilesModule,
    HealthModule,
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
        FilesModule,
        HealthModule,
        PreparationsModule,
        PresignModule,
        PrismaModule,
		TranslateModule,
        VocabularyModule,
        WorkspaceModule,
    ],
})
export class AppModule { }
