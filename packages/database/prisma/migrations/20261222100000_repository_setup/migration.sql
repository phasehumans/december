-- CreateTable
CREATE TABLE "RepositorySetup" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "gitProvider" "GitProvider" NOT NULL DEFAULT 'GITHUB',
    "repoFullName" TEXT NOT NULL,
    "commands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "testCommand" TEXT,
    "lintCommand" TEXT,
    "typecheckCommand" TEXT,
    "devCommand" TEXT,
    "snapshotId" TEXT,
    "snapshotKey" TEXT,
    "snapshotAt" TIMESTAMP(3),
    "snapshotUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RepositorySetup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RepositorySetup_userId_gitProvider_repoFullName_key" ON "RepositorySetup"("userId", "gitProvider", "repoFullName");

-- CreateIndex
CREATE INDEX "RepositorySetup_snapshotUsedAt_idx" ON "RepositorySetup"("snapshotUsedAt");

-- AddForeignKey
ALTER TABLE "RepositorySetup" ADD CONSTRAINT "RepositorySetup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
