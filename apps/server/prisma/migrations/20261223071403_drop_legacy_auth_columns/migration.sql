/*
  Warnings:

  - You are about to drop the column `cryptoSalt` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `passwordAlgo` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `passwordHash` on the `User` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "User" DROP COLUMN "cryptoSalt",
DROP COLUMN "passwordAlgo",
DROP COLUMN "passwordHash";
