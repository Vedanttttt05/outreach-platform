-- A name you typed on the Review page is used as it is. The others are greeted by name only when it is surely a person's.
ALTER TABLE "Lead" ADD COLUMN "nameByHand" BOOLEAN NOT NULL DEFAULT false;
