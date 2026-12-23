-- The watchlist: companies whose job boards are checked every day, and the openings found there.
-- Only adds tables: nothing stored changes.

-- CreateTable
CREATE TABLE "Watch" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "domain" TEXT,
    "careersUrl" TEXT,
    "board" TEXT,
    "handle" TEXT,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "removedAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "problem" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Watch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Opening" (
    "id" SERIAL NOT NULL,
    "watchId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "location" TEXT,
    "place" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "hiddenAt" TIMESTAMP(3),

    CONSTRAINT "Opening_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Watch_url_key" ON "Watch"("url");

-- CreateIndex
CREATE INDEX "Watch_domain_idx" ON "Watch"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "Watch_board_handle_key" ON "Watch"("board", "handle");

-- CreateIndex
CREATE UNIQUE INDEX "Opening_watchId_key_key" ON "Opening"("watchId", "key");

-- AddForeignKey
ALTER TABLE "Opening" ADD CONSTRAINT "Opening_watchId_fkey" FOREIGN KEY ("watchId") REFERENCES "Watch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

