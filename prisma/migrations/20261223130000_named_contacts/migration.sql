-- The people a company names, and what its mail server says about each contact's mailbox.

-- AlterEnum
ALTER TYPE "EmailSource" ADD VALUE IF NOT EXISTS 'NAME_PATTERN';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN "contactsCheckedAt" TIMESTAMP(3),
ADD COLUMN "people" JSONB;

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN "mailboxCheck" TEXT,
ADD COLUMN "mailboxCheckedAt" TIMESTAMP(3);
