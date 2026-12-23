-- Companies you add yourself, and emails that ask for a full-time job instead of an internship.

-- AlterEnum
ALTER TYPE "EmailSource" ADD VALUE 'MANUAL';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "openRole" TEXT,
ADD COLUMN     "pickedAt" TIMESTAMP(3),
ADD COLUMN     "pitch" TEXT;
