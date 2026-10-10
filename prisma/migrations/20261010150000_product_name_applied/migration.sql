-- The product the AI check confirmed on the company's own site, and when you applied on its jobs page.
ALTER TABLE "Company" ADD COLUMN "appliedAt" TIMESTAMP(3),
ADD COLUMN "productName" TEXT;
