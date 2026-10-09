-- AlterEnum
ALTER TYPE "CompanySource" ADD VALUE 'YC';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "hiring" BOOLEAN,
ADD COLUMN     "jobsUrl" TEXT,
ADD COLUMN     "productCompany" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Company_productCompany_idx" ON "Company"("productCompany");
