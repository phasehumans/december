-- The plain text token of the old GitHub sign-in (#656). Nothing reads or writes it, and all rows
-- are null. Deploy this only after the release where the Prisma client skips the column: migrations
-- run while the old server is still live.
ALTER TABLE "User" DROP COLUMN "githubToken";
