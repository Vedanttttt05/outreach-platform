-- What each company is (product company, agency...), your own answer to that, and its matching openings.
-- Only adds columns: nothing stored changes, and the types are filled in by the next recalculation.

-- CreateEnum
CREATE TYPE "CompanyType" AS ENUM ('PRODUCT', 'UNCLEAR', 'OTHER', 'AGENCY', 'LARGE');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "companyType" "CompanyType",
ADD COLUMN     "typeByYou" "CompanyType",
ADD COLUMN     "emailAnywayAt" TIMESTAMP(3),
ADD COLUMN     "openings" JSONB;

-- CreateIndex
CREATE INDEX "Company_companyType_idx" ON "Company"("companyType");
