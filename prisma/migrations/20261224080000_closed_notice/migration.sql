-- What a company's own website says about having shut down: nobody there is emailed, unless you say that it's still open.
ALTER TABLE "Company" ADD COLUMN "closedNotice" TEXT, ADD COLUMN "openByYouAt" TIMESTAMP(3);
