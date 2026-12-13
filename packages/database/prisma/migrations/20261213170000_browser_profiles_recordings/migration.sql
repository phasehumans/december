-- safe to run twice: every statement checks if its object is there already
-- AlterEnum
ALTER TYPE "ArtifactKind" ADD VALUE IF NOT EXISTS 'RECORDING';

-- CreateTable
CREATE TABLE IF NOT EXISTS "BrowserProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "repoKey" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrowserProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "BrowserProfile_userId_repoKey_key" ON "BrowserProfile"("userId", "repoKey");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "BrowserProfile" ADD CONSTRAINT "BrowserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
