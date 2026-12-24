-- Emails go out through nodemailer-outbox (docs/OUTBOX_PLAN.md). "sentAt" is empty until the mail server took the email.
ALTER TABLE "EmailLog" ADD COLUMN "outboxId" UUID,
ADD COLUMN "queuedAt" TIMESTAMP(3),
ADD COLUMN "resendAskedAt" TIMESTAMP(3),
ADD COLUMN "resent" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "sentAt" DROP NOT NULL,
ALTER COLUMN "sentAt" DROP DEFAULT;

CREATE UNIQUE INDEX "EmailLog_outboxId_key" ON "EmailLog"("outboxId");
