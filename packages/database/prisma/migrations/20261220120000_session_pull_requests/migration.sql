-- a session can have several pull requests over its life: one row each. the pr* fields of
-- Session stay and keep meaning the newest one. every session that opened a pull request
-- gets its row from those fields.
-- safe to run twice: every statement checks if its object is there already

-- CreateTable
CREATE TABLE IF NOT EXISTS "SessionPullRequest" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "gitProvider" "GitProvider" NOT NULL DEFAULT 'GITHUB',
    "repoId" TEXT,
    "number" INTEGER NOT NULL,
    "url" TEXT,
    "title" TEXT,
    "state" TEXT,
    "headRef" TEXT,
    "baseRef" TEXT,
    "openedAt" TIMESTAMP(3),
    "mergedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "hostUpdatedAt" TIMESTAMP(3),
    "additions" INTEGER,
    "deletions" INTEGER,
    "changedFiles" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionPullRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SessionPullRequest_sessionId_number_key" ON "SessionPullRequest"("sessionId", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SessionPullRequest_repoId_number_idx" ON "SessionPullRequest"("repoId", "number");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "SessionPullRequest" ADD CONSTRAINT "SessionPullRequest_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- backfill: the one pull request each session saved. Session.branch is the base branch,
-- prBranch the head. a second run finds the row and inserts nothing
INSERT INTO "SessionPullRequest" (
    "id", "sessionId", "gitProvider", "repoId", "number", "url", "title", "state",
    "headRef", "baseRef", "openedAt", "mergedAt", "closedAt", "hostUpdatedAt",
    "additions", "deletions", "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid()::text, s."id", s."gitProvider", s."githubRepoId", s."prNumber", s."prUrl",
    s."prTitle", s."prState", s."prBranch", s."branch", s."prOpenedAt", s."prMergedAt",
    s."prClosedAt", s."prUpdatedAt", s."prAdditions", s."prDeletions",
    COALESCE(s."prOpenedAt", s."createdAt"), CURRENT_TIMESTAMP
FROM "Session" s
WHERE s."prNumber" IS NOT NULL
ON CONFLICT ("sessionId", "number") DO NOTHING;
