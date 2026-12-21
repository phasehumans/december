-- archive after is now 1, 7 or 15 days, 7 by default, and Never is gone.
-- Never (empty) becomes 7 and 30 becomes 15, so nobody gets a longer time than before
UPDATE "User" SET "archiveAfterDays" = 7 WHERE "archiveAfterDays" IS NULL;
UPDATE "User" SET "archiveAfterDays" = 15 WHERE "archiveAfterDays" > 15;
UPDATE "User" SET "archiveAfterDays" = 7 WHERE "archiveAfterDays" NOT IN (1, 7, 15);

ALTER TABLE "User" ALTER COLUMN "archiveAfterDays" SET DEFAULT 7;
ALTER TABLE "User" ALTER COLUMN "archiveAfterDays" SET NOT NULL;
