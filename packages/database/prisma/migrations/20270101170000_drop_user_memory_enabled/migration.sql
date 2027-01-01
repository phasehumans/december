-- The old "Let December save memories" switch. Saving is always on, and no code reads or writes
-- the column. Deploy this only after the release where the Prisma client skips the column:
-- migrations run while the old server is still live.
ALTER TABLE "User" DROP COLUMN IF EXISTS "memoryEnabled";
