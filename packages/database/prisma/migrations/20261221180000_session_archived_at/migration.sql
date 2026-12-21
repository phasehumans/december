-- a session is deleted 30 days after it is archived, not 30 days after its last change.
-- sessions archived today start their 30 days now
ALTER TABLE "Session" ADD COLUMN "archivedAt" TIMESTAMP(3);
UPDATE "Session" SET "archivedAt" = CURRENT_TIMESTAMP WHERE "isArchived" = true;
CREATE INDEX "Session_isArchived_archivedAt_idx" ON "Session"("isArchived", "archivedAt");
