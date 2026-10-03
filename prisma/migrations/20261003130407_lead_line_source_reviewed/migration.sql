-- CreateEnum
CREATE TYPE "LineSource" AS ENUM ('OLLAMA', 'FALLBACK', 'MANUAL', 'CSV');

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "lineSource" "LineSource",
ADD COLUMN     "reviewedAt" TIMESTAMP(3);
