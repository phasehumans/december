-- safe to run twice: every statement checks if its object is there already
-- AlterTable
ALTER TABLE "Feedback" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "Feedback" ADD COLUMN IF NOT EXISTS "error" JSONB;
