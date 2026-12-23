import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import {
    AuthModule,
    ColorPanelModule,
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
