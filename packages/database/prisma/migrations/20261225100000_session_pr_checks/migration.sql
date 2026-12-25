-- the state of the checks on the newest commit of the session's pull request (#672):
-- pending, passing or failing, set from the check_suite and check_run webhooks.
-- prChecksDetail holds what the state is made from: the pull request number, the head
-- commit, and the state of each check suite of that commit
ALTER TABLE "Session" ADD COLUMN "prChecks" TEXT;
ALTER TABLE "Session" ADD COLUMN "prChecksDetail" JSONB;
