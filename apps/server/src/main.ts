import { NestFactory } from "@nestjs/core";

import { AppModule } from "./app.module";
import { createCorsOptions, createValidationPipe, TimeoutInterceptor } from "./common";

const DEFAULT_PORT = 3000 as const;
const DEFAULT_HOST = "0.0.0.0";

const bootstrap = async () => {
    const app = await NestFactory.create(AppModule);

    app.enableCors(createCorsOptions());

    app.useGlobalInterceptors(new TimeoutInterceptor());
    app.useGlobalPipes(createValidationPipe());
    app.enableShutdownHooks();

    await app.listen(process.env.PORT ?? DEFAULT_PORT, process.env.HOST ?? DEFAULT_HOST);
};

bootstrap().catch(error => console.error(error));
