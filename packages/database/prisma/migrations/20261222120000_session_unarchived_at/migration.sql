-- "archive after" counts from the last update or from the unarchive, the later of the two.
-- before this, the daily archive took an unarchived old session back on the next day (#652)
ALTER TABLE "Session" ADD COLUMN "unarchivedAt" TIMESTAMP(3);
