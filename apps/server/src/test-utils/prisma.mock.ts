import { PrismaService } from "../modules/prisma";

const MODEL_METHODS = [
    "count",
    "create",
    "createMany",
    "delete",
    "deleteMany",
    "findFirst",
    "findMany",
    "findUnique",
    "findUniqueOrThrow",
    "update",
    "updateMany",
    "upsert",
] as const;

const MODELS = [
    "colorPanel",
    "colorSwatch",
    "pdfFile",
    "preparation",
    "preparationVocabularyTerm",
    "user",
    "vocabularyOccurrence",
    "vocabularyTerm",
    "workspace",
    "workspaceVocabularyTerm",
] as const;

type ModelMethod = (typeof MODEL_METHODS)[number];
type ModelName = (typeof MODELS)[number];

export type ModelMock = Record<ModelMethod, jest.Mock<Promise<unknown>>>;
export type PrismaMock =
    & Record<ModelName, ModelMock>
    & { readonly $transaction: jest.Mock<Promise<unknown>, [unknown, unknown?]>; };

const createModelMock = (): ModelMock => (
    Object.fromEntries(MODEL_METHODS.map((method) => [method, jest.fn()])) as ModelMock
);

/**
 * In-memory stand-in for PrismaService: every model delegate method is a bare jest.fn().
 * `$transaction` runs interactive callbacks against the same mock (so `tx.x.y` calls are asserted like `prisma.x.y`)
 * and resolves arrays of operations with Promise.all.
 */
export const createPrismaMock = (): PrismaMock => {
    const models = Object.fromEntries(MODELS.map((model) => [model, createModelMock()])) as Record<ModelName, ModelMock>;
    const prismaMock: PrismaMock = { ...models, $transaction: jest.fn() };

    prismaMock.$transaction.mockImplementation(async (operations: unknown) => (
        typeof operations === "function"
            ? operations(prismaMock)
            : Promise.all(operations as Array<Promise<unknown>>)
    ));

    return (prismaMock);
};

export const asPrismaService = (prismaMock: PrismaMock): PrismaService => (prismaMock as unknown as PrismaService);
