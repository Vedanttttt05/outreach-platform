-- Companies that answered: where the conversation stands, and what comes next.

-- CreateTable
CREATE TABLE "Conversation" (
    "companyId" INTEGER NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'email',
    "stage" TEXT NOT NULL DEFAULT 'replied',
    "notes" TEXT,
    "repliedAt" TIMESTAMP(3) NOT NULL,
    "answeredAt" TIMESTAMP(3),
    "nextAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("companyId")
);

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The companies that already answered.
INSERT INTO "Conversation" ("companyId", "repliedAt")
SELECT l."companyId", max(coalesce(e."receivedAt", l."updatedAt"))
FROM "Lead" l
LEFT JOIN "InboxEvent" e ON e."leadId" = l."id" AND e."type" = 'REPLY'
WHERE l."status" = 'REPLIED' AND l."companyId" IS NOT NULL
GROUP BY l."companyId";
