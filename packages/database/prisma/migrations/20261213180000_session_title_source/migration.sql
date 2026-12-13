-- safe to run twice: every statement checks if its object is there already
-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "SessionTitleSource" AS ENUM ('PROMPT', 'AUTO', 'MANUAL');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "titleSource" "SessionTitleSource";
