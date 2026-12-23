-- What each company's site shows of a product or an agency, and two discovery sources: Wikidata and
-- Hacker News "Who is hiring?" threads.

-- AlterEnum
ALTER TYPE "CompanySource" ADD VALUE IF NOT EXISTS 'WIKIDATA';
ALTER TYPE "CompanySource" ADD VALUE IF NOT EXISTS 'HN';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN "productSignals" JSONB;
