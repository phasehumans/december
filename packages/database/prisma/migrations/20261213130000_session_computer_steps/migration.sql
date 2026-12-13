-- safe to run twice: every statement checks if its object is there already
-- CreateTable
CREATE TABLE IF NOT EXISTS "SessionComputerStep" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "toolCallId" TEXT,
    "action" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT,
    "title" TEXT,
    "x" INTEGER,
    "y" INTEGER,
    "imageKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionComputerStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SessionComputerStep_sessionId_createdAt_idx" ON "SessionComputerStep"("sessionId", "createdAt");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "SessionComputerStep" ADD CONSTRAINT "SessionComputerStep_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
