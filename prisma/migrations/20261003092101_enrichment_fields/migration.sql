-- AlterEnum
ALTER TYPE "EmailSource" ADD VALUE 'LISTING';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "enrichError" TEXT,
ADD COLUMN     "scoreBreakdown" JSONB;
