-- AlterTable
ALTER TABLE "Feedback" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'feedback',
ADD COLUMN     "sessionId" TEXT;
