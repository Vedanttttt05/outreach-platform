-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "linkedinContactedAt" TIMESTAMP(3),
ADD COLUMN     "linkedinPeople" JSONB,
ADD COLUMN     "linkedinUrl" TEXT;
