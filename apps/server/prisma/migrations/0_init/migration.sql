-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "kdfVersion" INTEGER NOT NULL DEFAULT 1,
    "passwordHash" TEXT,
    "passwordAlgo" TEXT NOT NULL DEFAULT 'argon2id',
    "authKeyHash" TEXT,
    "cryptoSalt" TEXT NOT NULL,
    "kdfSalt" TEXT,
    "kdfParams" JSONB,
    "wrappedDek" TEXT,
    "recoveryAuthHash" TEXT,
    "wrappedDekRecovery" TEXT,
    "recoveryKeyCreatedAt" TIMESTAMP(3),
    "hashedRefreshToken" TEXT,
    "refreshTokenAlgo" TEXT NOT NULL DEFAULT 'argon2',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Workspace" (
    "colorPanelId" TEXT,
    "id" TEXT NOT NULL,
    "languages" JSONB NOT NULL,
    "name" TEXT NOT NULL,
    "nativeLanguage" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ColorPanel" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ColorPanel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ColorSwatch" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "panelId" TEXT NOT NULL,

    CONSTRAINT "ColorSwatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Preparation" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Preparation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdfFile" (
    "actions" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "language" TEXT,
    "name" TEXT NOT NULL,
    "s3Key" TEXT NOT NULL,
    "preparationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdfFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VocabularyTerm" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "colorJson" JSONB NOT NULL,
    "translations" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VocabularyTerm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreparationVocabularyTerm" (
    "preparationId" TEXT NOT NULL,
    "termId" TEXT NOT NULL,

    CONSTRAINT "PreparationVocabularyTerm_pkey" PRIMARY KEY ("preparationId","termId")
);

-- CreateTable
CREATE TABLE "WorkspaceVocabularyTerm" (
    "workspaceId" TEXT NOT NULL,
    "termId" TEXT NOT NULL,

    CONSTRAINT "WorkspaceVocabularyTerm_pkey" PRIMARY KEY ("workspaceId","termId")
);

-- CreateTable
CREATE TABLE "VocabularyOccurrence" (
    "id" TEXT NOT NULL,
    "termId" TEXT NOT NULL,
    "pdfFileId" TEXT NOT NULL,
    "pageIndex" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VocabularyOccurrence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "ColorSwatch_panelId_idx" ON "ColorSwatch"("panelId");

-- CreateIndex
CREATE INDEX "PdfFile_preparationId_idx" ON "PdfFile"("preparationId");

-- CreateIndex
CREATE INDEX "VocabularyTerm_clientId_idx" ON "VocabularyTerm"("clientId");

-- CreateIndex
CREATE INDEX "PreparationVocabularyTerm_termId_idx" ON "PreparationVocabularyTerm"("termId");

-- CreateIndex
CREATE INDEX "WorkspaceVocabularyTerm_termId_idx" ON "WorkspaceVocabularyTerm"("termId");

-- CreateIndex
CREATE INDEX "WorkspaceVocabularyTerm_workspaceId_idx" ON "WorkspaceVocabularyTerm"("workspaceId");

-- CreateIndex
CREATE INDEX "VocabularyOccurrence_termId_idx" ON "VocabularyOccurrence"("termId");

-- CreateIndex
CREATE INDEX "VocabularyOccurrence_pdfFileId_pageIndex_idx" ON "VocabularyOccurrence"("pdfFileId", "pageIndex");

-- CreateIndex
CREATE UNIQUE INDEX "VocabularyOccurrence_pdfFileId_pageIndex_termId_key" ON "VocabularyOccurrence"("pdfFileId", "pageIndex", "termId");

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_colorPanelId_fkey" FOREIGN KEY ("colorPanelId") REFERENCES "ColorPanel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColorPanel" ADD CONSTRAINT "ColorPanel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColorSwatch" ADD CONSTRAINT "ColorSwatch_panelId_fkey" FOREIGN KEY ("panelId") REFERENCES "ColorPanel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Preparation" ADD CONSTRAINT "Preparation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfFile" ADD CONSTRAINT "PdfFile_preparationId_fkey" FOREIGN KEY ("preparationId") REFERENCES "Preparation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationVocabularyTerm" ADD CONSTRAINT "PreparationVocabularyTerm_preparationId_fkey" FOREIGN KEY ("preparationId") REFERENCES "Preparation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationVocabularyTerm" ADD CONSTRAINT "PreparationVocabularyTerm_termId_fkey" FOREIGN KEY ("termId") REFERENCES "VocabularyTerm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceVocabularyTerm" ADD CONSTRAINT "WorkspaceVocabularyTerm_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceVocabularyTerm" ADD CONSTRAINT "WorkspaceVocabularyTerm_termId_fkey" FOREIGN KEY ("termId") REFERENCES "VocabularyTerm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularyOccurrence" ADD CONSTRAINT "VocabularyOccurrence_termId_fkey" FOREIGN KEY ("termId") REFERENCES "VocabularyTerm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularyOccurrence" ADD CONSTRAINT "VocabularyOccurrence_pdfFileId_fkey" FOREIGN KEY ("pdfFileId") REFERENCES "PdfFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

