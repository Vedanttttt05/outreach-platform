-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "discoveredEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];
