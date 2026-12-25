-- the time the agent worked in a cloud session (#672). workedMs is the sum of the runs that
-- ended, in milliseconds. runStartedAt is the start of the part of a run that is counted
-- now; it is empty when no run works, and while a run waits for an answer of the user.
-- sessions from before this change start at zero: the old time is not known
ALTER TABLE "Session" ADD COLUMN "workedMs" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Session" ADD COLUMN "runStartedAt" TIMESTAMP(3);
