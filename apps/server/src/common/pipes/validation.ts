import { ValidationPipe } from "@nestjs/common";

/**
 * Global validation applied in main.ts (and by the HTTP test helpers): enforces DTO decorators,
 * rejects unknown fields with 400 and turns bodies into DTO instances (nested `@Type(...)` included).
 * No implicit conversion: JSON bodies already carry numbers, and no route reads a numeric param/query.
 */
export const createValidationPipe = (): ValidationPipe => (
    new ValidationPipe({
        forbidNonWhitelisted: true,
        transform: true,
        whitelist: true,
    })
);
