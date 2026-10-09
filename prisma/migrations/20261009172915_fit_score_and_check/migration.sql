-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "fitCheck" JSONB,
ADD COLUMN     "fitScore" INTEGER NOT NULL DEFAULT 0;

-- Backfill: the fit score is the score without the contact rules.
UPDATE "Company" AS c
SET "fitScore" = c."score" - COALESCE((
  SELECT SUM((item->>'points')::int)
  FROM jsonb_array_elements(c."scoreBreakdown") AS item
  WHERE item->>'rule' IN ('Named or leader email', 'Only generic or guessed emails')
), 0)
WHERE jsonb_typeof(c."scoreBreakdown") = 'array';

-- CreateIndex
CREATE INDEX "Company_fitScore_idx" ON "Company"("fitScore");
