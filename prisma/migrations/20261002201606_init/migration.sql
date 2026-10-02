-- CreateEnum
CREATE TYPE "CompanySource" AS ENUM ('OVERPASS', 'GEOAPIFY', 'FOURSQUARE', 'MCA', 'GITHUB', 'CSV', 'MANUAL');

-- CreateEnum
CREATE TYPE "EmailSource" AS ENUM ('SCRAPED_SITE', 'GITHUB_PROFILE', 'HUNTER', 'PATTERN_GUESS', 'CSV');

-- CreateEnum
CREATE TYPE "Confidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'READY', 'SENT', 'FOLLOWUP_1', 'FOLLOWUP_2', 'REPLIED', 'BOUNCED', 'UNSUBSCRIBED', 'REJECTED');

-- CreateEnum
CREATE TYPE "EmailType" AS ENUM ('INITIAL', 'FOLLOWUP_1', 'FOLLOWUP_2');

-- CreateTable
CREATE TABLE "City" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "state" TEXT,
    "country" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "bboxSouth" DOUBLE PRECISION NOT NULL,
    "bboxWest" DOUBLE PRECISION NOT NULL,
    "bboxNorth" DOUBLE PRECISION NOT NULL,
    "bboxEast" DOUBLE PRECISION NOT NULL,
    "radiusKm" INTEGER NOT NULL DEFAULT 15,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastDiscoveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "City_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Company" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "domain" TEXT,
    "website" TEXT,
    "description" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "homepageText" TEXT,
    "cityId" INTEGER,
    "source" "CompanySource" NOT NULL,
    "techStack" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "matchedKeywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hasCareersPage" BOOLEAN NOT NULL DEFAULT false,
    "mentionsInternship" BOOLEAN NOT NULL DEFAULT false,
    "githubOrg" TEXT,
    "score" INTEGER NOT NULL DEFAULT 0,
    "enrichedAt" TIMESTAMP(3),
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER,
    "name" TEXT,
    "email" TEXT NOT NULL,
    "role" TEXT,
    "emailSource" "EmailSource" NOT NULL,
    "confidence" "Confidence" NOT NULL,
    "personalizedLine" TEXT,
    "subject" TEXT,
    "notes" TEXT,
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "messageId" TEXT,
    "lastMessageId" TEXT,
    "lastContactedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailLog" (
    "id" SERIAL NOT NULL,
    "leadId" INTEGER NOT NULL,
    "type" "EmailType" NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiUsage" (
    "id" SERIAL NOT NULL,
    "provider" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ApiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "City_name_key" ON "City"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Company_domain_key" ON "Company"("domain");

-- CreateIndex
CREATE INDEX "Company_cityId_idx" ON "Company"("cityId");

-- CreateIndex
CREATE INDEX "Company_enrichedAt_idx" ON "Company"("enrichedAt");

-- CreateIndex
CREATE INDEX "Company_score_idx" ON "Company"("score");

-- CreateIndex
CREATE UNIQUE INDEX "Company_normalizedName_cityId_key" ON "Company"("normalizedName", "cityId");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_email_key" ON "Lead"("email");

-- CreateIndex
CREATE INDEX "Lead_status_idx" ON "Lead"("status");

-- CreateIndex
CREATE INDEX "Lead_companyId_idx" ON "Lead"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailLog_messageId_key" ON "EmailLog"("messageId");

-- CreateIndex
CREATE INDEX "EmailLog_sentAt_idx" ON "EmailLog"("sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailLog_leadId_type_key" ON "EmailLog"("leadId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ApiUsage_provider_month_key" ON "ApiUsage"("provider", "month");

-- AddForeignKey
ALTER TABLE "Company" ADD CONSTRAINT "Company_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
